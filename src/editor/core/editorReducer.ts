import {
  createDefaultProjectDocument,
  createEllipseItem,
  createLineItem,
  createNgonItem,
  createPolygonItem,
  createRectangleItem,
  createTextItem,
} from '../document/documentDefaults';
import { normalizeCanvasDimension, normalizeProjectDocument } from '../document/documentNormalizer';
import { drawnFontFamiliesOf } from '../fonts/boldWeight';
import { fontEntriesForFile } from '../fonts/fontModel';
import { isStraightLine } from '../document/polygonVertices';
import {
  collectLeafItems,
  getNodeById,
  getNodeIds,
  groupNodes,
  insertNodesAt,
  isGroupNode,
  moveNode,
  removeNodesByIds,
  reorderNodes,
  ungroupNode,
  updateGeneratorItemSizes,
  updateGroupNode,
  updateItemNode,
} from '../document/sceneGraph';
import type {
  CanvasItem,
  CanvasLeafKind,
  DocumentFontReference,
  EditorCommand,
  ProjectDocument,
  UploadedFont,
} from '../document/documentTypes';
import {
  createDefaultEditorState,
  createDefaultHistoryState,
  createDefaultSessionState,
  type EditorState,
  type SessionState,
} from './editorState';
import { normalizeSelectionForNodes } from './selectionOps';
import {
  toEditorAction,
  type DocumentAction,
  type DocumentCommand,
  type EditorAction,
  type InteractionAction,
  type SelectionAction,
  type SessionAction,
  type TransactionAction,
} from './editorActions';

function normalizeSelectionForDocument(
  selectedNodeIds: string[],
  document: ProjectDocument
): string[] {
  // Use getNodeIds to flatten the tree (includes group IDs), then delegate
  // to the shared dedup-and-filter logic in selectionOps.
  const allNodes = getNodeIds(document.nodes).map((id) => ({ id }));
  return normalizeSelectionForNodes(selectedNodeIds, allNodes);
}

interface DocumentCommandResult {
  nextDocument: ProjectDocument;
  selectionOverride?: string[];
}

function replaceDocumentNodes(document: ProjectDocument, nodes: ProjectDocument['nodes']): ProjectDocument {
  return {
    ...document,
    nodes,
  };
}

function isFontReferenced(
  fonts: readonly DocumentFontReference[],
  font: DocumentFontReference
): boolean {
  return fonts.some(
    (entry) =>
      entry.family === font.family &&
      entry.sourceName === font.sourceName &&
      entry.kind === font.kind
  );
}

export function applyDocumentCommand(
  document: ProjectDocument,
  command: DocumentCommand
): ProjectDocument {
  return applyDocumentCommandWithEffects(document, command).nextDocument;
}

function applyDocumentCommandWithEffects(
  document: ProjectDocument,
  command: DocumentCommand
): DocumentCommandResult {
  const currentDocument = normalizeProjectDocument(document);
  let result: DocumentCommandResult;

  switch (command.type) {
    case 'add_node':
      result = {
        nextDocument: replaceDocumentNodes(currentDocument, [...currentDocument.nodes, command.item]),
        selectionOverride: [command.item.id],
      };
      break;
    case 'insert_nodes':
      result = {
        nextDocument: replaceDocumentNodes(
          currentDocument,
          insertNodesAt(currentDocument.nodes, command.nodes, command.parentId ?? null, command.index)
        ),
        selectionOverride: command.nodes.map((node) => node.id),
      };
      break;
    case 'delete_nodes': {
      const deletedIds = new Set(command.nodeIds);
      result = {
        nextDocument: replaceDocumentNodes(
          currentDocument,
          removeNodesByIds(currentDocument.nodes, deletedIds)
        ),
      };
      break;
    }
    case 'update_node':
      result = {
        nextDocument: replaceDocumentNodes(
          currentDocument,
          updateItemNode(currentDocument.nodes, command.itemId, command.changes)
        ),
      };
      break;
    case 'update_group':
      result = {
        nextDocument: replaceDocumentNodes(
          currentDocument,
          updateGroupNode(currentDocument.nodes, command.groupId, command.changes)
        ),
      };
      break;
    case 'group_nodes': {
      const grouped = groupNodes(currentDocument.nodes, command.nodeIds);
      result = grouped
        ? {
            nextDocument: replaceDocumentNodes(currentDocument, grouped.nextNodes),
            selectionOverride: [grouped.groupId],
          }
        : { nextDocument: currentDocument };
      break;
    }
    case 'ungroup_node': {
      const ungrouped = ungroupNode(currentDocument.nodes, command.groupId);
      result = ungrouped
        ? {
            nextDocument: replaceDocumentNodes(currentDocument, ungrouped.nextNodes),
            selectionOverride: ungrouped.childIds,
          }
        : { nextDocument: currentDocument };
      break;
    }
    case 'set_canvas_size': {
      // Rounded and capped here, not only by the normalizer afterwards, so the
      // generators are sized to the canvas as it is stored.
      const width = normalizeCanvasDimension(command.canvas.width);
      const height = normalizeCanvasDimension(command.canvas.height);
      result = {
        nextDocument: {
          ...currentDocument,
          canvas: { width, height, presetId: command.canvas.presetId },
          nodes: updateGeneratorItemSizes(currentDocument.nodes, width, height),
        },
      };
      break;
    }
    case 'set_background':
      result = {
        nextDocument: {
          ...currentDocument,
          background: command.background,
        },
      };
      break;
    case 'set_canvas_name':
      result = {
        nextDocument: {
          ...currentDocument,
          name: command.name,
        },
      };
      break;
    case 'reorder_node':
      result = {
        nextDocument: replaceDocumentNodes(
          currentDocument,
          reorderNodes(currentDocument.nodes, [command.nodeId], command.mode)
        ),
      };
      break;
    case 'reorder_nodes':
      result = {
        nextDocument: replaceDocumentNodes(
          currentDocument,
          reorderNodes(currentDocument.nodes, command.nodeIds, command.mode)
        ),
      };
      break;
    case 'move_node':
      result = {
        nextDocument: replaceDocumentNodes(
          currentDocument,
          moveNode(currentDocument.nodes, command.nodeId, command.targetParentId, command.targetIndex)
        ),
      };
      break;
    case 'register_font':
      result = {
        nextDocument: isFontReferenced(document.fonts, command.font)
          ? currentDocument
          : {
              ...currentDocument,
              fonts: [...currentDocument.fonts, command.font],
            },
      };
      break;
    case 'load_document':
      result = {
        nextDocument: normalizeProjectDocument(command.document as ProjectDocument),
      };
      break;
  }

  return {
    ...result,
    nextDocument: normalizeProjectDocument(result.nextDocument),
  };
}

/**
 * Adds a registered font file to the font list, as every entry the font loader
 * registered it as: a Bold file is also its family's "<Family> Bold" entry
 * (`fontEntriesForFile`).
 */
function registerAvailableFont(session: SessionState, font: UploadedFont): SessionState {
  const added = fontEntriesForFile(font).filter(
    (entry) =>
      !session.availableFonts.some(
        (available) =>
          available.family === entry.family && available.sourceName === entry.sourceName
      )
  );
  return added.length === 0
    ? session
    : { ...session, availableFonts: [...session.availableFonts, ...added] };
}

function applyDocumentSelectionEffects(
  session: SessionState,
  commandResult: DocumentCommandResult
): SessionState {
  const selectedNodeIds = commandResult.selectionOverride
    ? commandResult.selectionOverride
    : normalizeSelectionForDocument(session.selectedNodeIds, commandResult.nextDocument);
  return {
    ...session,
    selectedNodeIds,
  };
}

/**
 * Whether two documents hold the same values. Commands rebuild the document
 * even when they change nothing (the normalizer copies it), so identity cannot
 * tell an edit that left everything as it was, such as the preset that is
 * already selected or typing that ends at the text it started from. Such an
 * edit records no undo step. A key set to `undefined` equals a missing one.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, index) => sameValue(entry, b[index]))
    );
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (!sameValue(left[key], right[key])) return false;
  }
  return true;
}

function isHistoryWorthyDocumentCommand(command: DocumentCommand): boolean {
  return command.type !== 'register_font';
}

function containsHistoryWorthyDocumentAction(actions: Array<DocumentAction | SelectionAction | SessionAction>): boolean {
  return actions.some(
    (action) => action.family === 'document' && isHistoryWorthyDocumentCommand(action.command)
  );
}

function reduceDocumentAction(
  state: EditorState,
  action: DocumentAction,
  options: { suppressHistory?: boolean } = {}
): EditorState {
  const commandResult = applyDocumentCommandWithEffects(state.document, action.command);
  const nextSession = applyDocumentSelectionEffects(state.session, commandResult);

  if (!options.suppressHistory && action.command.type === 'load_document') {
    return {
      document: commandResult.nextDocument,
      session: { ...createDefaultSessionState(), availableFonts: state.session.availableFonts },
      history: createDefaultHistoryState(),
      interactionSnapshot: null,
    };
  }

  const suppressForInteraction = state.interactionSnapshot !== null;

  return {
    ...state,
    document: commandResult.nextDocument,
    session: nextSession,
    history:
      options.suppressHistory ||
      suppressForInteraction ||
      !isHistoryWorthyDocumentCommand(action.command) ||
      sameValue(state.document, commandResult.nextDocument)
        ? state.history
        : {
            past: [...state.history.past, state.document],
            future: [],
          },
  };
}

function reduceSelectionAction(state: EditorState, action: SelectionAction): EditorState {
  return {
    ...state,
    session: {
      ...state.session,
      selectedNodeIds: normalizeSelectionForDocument(
        action.command.type === 'select_nodes'
          ? action.command.nodeIds
          : [],
        state.document
      ),
    },
  };
}

function reduceSessionAction(state: EditorState, action: SessionAction): EditorState {
  switch (action.type) {
    case 'set_active_tool':
      return {
        ...state,
        session: { ...state.session, activeTool: action.tool },
      };
    case 'register_available_font':
      return {
        ...state,
        session: registerAvailableFont(state.session, action.font),
      };
    case 'set_missing_font_families':
      return {
        ...state,
        session: { ...state.session, missingFontFamilies: action.families },
      };
    case 'set_export_scale':
      return {
        ...state,
        session: { ...state.session, exportScale: action.scale },
      };
    case 'set_selected_polygon_vertex':
      return {
        ...state,
        session: { ...state.session, selectedPolygonVertex: action.selection },
      };
  }
}

function reduceTransactionAction(state: EditorState, action: TransactionAction): EditorState {
  const nextState = action.actions.reduce<EditorState>((currentState, currentAction) => {
    switch (currentAction.family) {
      case 'document':
        return reduceDocumentAction(currentState, currentAction, { suppressHistory: true });
      case 'selection':
        return reduceSelectionAction(currentState, currentAction);
      case 'session':
        return reduceSessionAction(currentState, currentAction);
    }
  }, state);

  const historyMode = action.historyMode ?? 'single';
  if (historyMode === 'none') {
    return nextState;
  }

  if (historyMode === 'reset') {
    return {
      ...nextState,
      history: createDefaultHistoryState(),
      interactionSnapshot: null,
    };
  }

  if (state.interactionSnapshot !== null) {
    return nextState;
  }

  if (
    !containsHistoryWorthyDocumentAction(action.actions) ||
    sameValue(state.document, nextState.document)
  ) {
    return nextState;
  }

  return {
    ...nextState,
    history: {
      past: [...state.history.past, state.document],
      future: [],
    },
  };
}

function reduceInteractionAction(state: EditorState, action: InteractionAction): EditorState {
  switch (action.type) {
    case 'begin': {
      // Double-begin guard: if already mid-interaction, keep the original snapshot.
      if (state.interactionSnapshot !== null) {
        return state;
      }
      return { ...state, interactionSnapshot: state.document };
    }
    case 'commit': {
      const snapshot = state.interactionSnapshot;
      if (snapshot === null) {
        return state;
      }
      // No net change — drop the snapshot without touching history.
      if (sameValue(snapshot, state.document)) {
        return { ...state, interactionSnapshot: null };
      }
      return {
        ...state,
        interactionSnapshot: null,
        history: {
          past: [...state.history.past, snapshot],
          future: [],
        },
      };
    }
    case 'cancel': {
      const snapshot = state.interactionSnapshot;
      if (snapshot === null) {
        return state;
      }
      return {
        ...state,
        document: snapshot,
        session: {
          ...state.session,
          selectedNodeIds: normalizeSelectionForDocument(
            state.session.selectedNodeIds,
            snapshot
          ),
        },
        interactionSnapshot: null,
      };
    }
  }
}

/**
 * Drop a dangling polygon-vertex sub-selection: it survives only while its
 * polygon is still the one selected node, a polygon item whose vertex list
 * covers the index (covers deletes, undo/redo, selection changes, and document
 * loads). Once Ctrl+A or Shift-click adds other nodes, the arrow keys and
 * Delete act on the whole selection, so the sub-selection goes. A straight
 * line never holds one, so a line that is back to its two ends (an undone
 * split, a deleted point) loses it here too.
 */
function reconcilePolygonVertexSelection(state: EditorState): EditorState {
  const selection = state.session.selectedPolygonVertex;
  if (!selection) {
    return state;
  }
  const node = getNodeById(state.document.nodes, selection.itemId);
  const valid =
    node !== undefined &&
    !isGroupNode(node) &&
    node.kind === 'polygon' &&
    !isStraightLine(node) &&
    selection.vertexIndex >= 0 &&
    selection.vertexIndex < node.vertices.length &&
    state.session.selectedNodeIds.length === 1 &&
    state.session.selectedNodeIds[0] === selection.itemId;
  if (valid) {
    return state;
  }
  return {
    ...state,
    session: { ...state.session, selectedPolygonVertex: null },
  };
}

function toFontReference({ family, sourceName, kind }: UploadedFont): DocumentFontReference {
  return { family, sourceName, kind };
}

/**
 * Keep the document's font references in step with the fonts its text is set in.
 *
 * The references decide what happens to a font outside the canvas: at startup
 * only the uploaded files the document or a favorite references are restored and
 * the rest are deleted from storage, and SVG export treats a family without a
 * reference as a system font it cannot outline. So text whose family has no
 * reference loses an uploaded font on the next reload, and cannot be exported.
 *
 * 1. A family that text is drawn with gets a reference to the first file the
 *    session has for it, unless it already has one. That is the family the text
 *    is set in and, for bold text, the heavier weight of its typeface that the
 *    bold is drawn in (`drawnFontFamiliesOf`): without a reference an uploaded
 *    heavier weight would be gone after a reload, and the bold faked from then on. Text reaches the document in many
 *    ways (font picker, paste, favorite, text tool, opened project, undo/redo),
 *    and a reference is dropped as soon as no text uses its family, so a cut
 *    followed by a paste has to put it back.
 * 2. A referenced family gets a reference to every uploaded file it has. A
 *    family can be uploaded as several files (regular, bold, …) which the browser
 *    picks between by weight and style, and a file left out would be deleted on
 *    the next reload. Bundled files load at every start, so one reference is
 *    enough for them.
 *
 * Running after every action also covers a font that is uploaded while text
 * already uses its family.
 */
function reconcileFontReferences(state: EditorState): EditorState {
  const { availableFonts } = state.session;
  if (availableFonts.length === 0) {
    return state;
  }
  const { fonts, nodes } = state.document;
  const referencedFamilies = new Set(fonts.map((font) => font.family));
  const added: DocumentFontReference[] = [];

  for (const item of nodes.flatMap(collectLeafItems)) {
    if (item.kind !== 'text') {
      continue;
    }
    for (const family of drawnFontFamiliesOf(item, availableFonts)) {
      if (referencedFamilies.has(family)) {
        continue;
      }
      const firstFile = availableFonts.find((font) => font.family === family);
      if (firstFile) {
        referencedFamilies.add(firstFile.family);
        added.push(toFontReference(firstFile));
      }
    }
  }

  for (const font of availableFonts) {
    if (font.kind !== 'uploaded' || !referencedFamilies.has(font.family)) {
      continue;
    }
    const reference = toFontReference(font);
    if (!isFontReferenced(fonts, reference) && !isFontReferenced(added, reference)) {
      added.push(reference);
    }
  }

  if (added.length === 0) {
    return state;
  }
  return {
    ...state,
    document: { ...state.document, fonts: [...fonts, ...added] },
  };
}

export function reduceEditorState(state: EditorState, action: EditorAction): EditorState {
  const next = reduceEditorStateForAction(state, action);
  return reconcilePolygonVertexSelection(
    reconcileFontReferences(
      action.family === 'history' ? dropVertexSelectionOnCountChange(state, next) : next
    )
  );
}

/**
 * An undo or redo that adds or removes points of the polygon holding the vertex
 * sub-selection leaves its index on a different corner (undoing a "+" insert
 * moves every later point down one), and the next Delete or arrow key would act
 * on a corner the user never picked. Drop the sub-selection then. An undo that
 * only moves points keeps it, since its index still names the same corner.
 */
function dropVertexSelectionOnCountChange(previous: EditorState, next: EditorState): EditorState {
  const selection = next.session.selectedPolygonVertex;
  if (!selection || previous.document === next.document) {
    return next;
  }
  const vertexCount = (document: ProjectDocument) => {
    const node = getNodeById(document.nodes, selection.itemId);
    return node && !isGroupNode(node) && node.kind === 'polygon' ? node.vertices.length : -1;
  };
  if (vertexCount(previous.document) === vertexCount(next.document)) {
    return next;
  }
  return { ...next, session: { ...next.session, selectedPolygonVertex: null } };
}

function reduceEditorStateForAction(state: EditorState, action: EditorAction): EditorState {
  switch (action.family) {
    case 'document':
      return reduceDocumentAction(state, action);
    case 'selection':
      return reduceSelectionAction(state, action);
    case 'session':
      return reduceSessionAction(state, action);
    case 'transaction':
      return reduceTransactionAction(state, action);
    case 'interaction':
      return reduceInteractionAction(state, action);
    case 'history':
      // Undo/redo while mid-interaction would corrupt the snapshot's meaning —
      // silently ignore so the drag can complete normally.
      if (state.interactionSnapshot !== null && (action.type === 'undo' || action.type === 'redo')) {
        return state;
      }
      switch (action.type) {
        case 'undo': {
          const previousDocument = state.history.past.at(-1);
          if (!previousDocument) {
            return state;
          }
          return {
            ...state,
            document: previousDocument,
            session: {
              ...state.session,
              selectedNodeIds: normalizeSelectionForDocument(
                state.session.selectedNodeIds,
                previousDocument
              ),
            },
            history: {
              past: state.history.past.slice(0, -1),
              future: [state.document, ...state.history.future],
            },
          };
        }
        case 'redo': {
          const nextDocument = state.history.future[0];
          if (!nextDocument) {
            return state;
          }
          return {
            ...state,
            document: nextDocument,
            session: {
              ...state.session,
              selectedNodeIds: normalizeSelectionForDocument(
                state.session.selectedNodeIds,
                nextDocument
              ),
            },
            history: {
              past: [...state.history.past, state.document],
              future: state.history.future.slice(1),
            },
          };
        }
        case 'reset_editor':
          return createDefaultEditorState(createDefaultProjectDocument());
      }
  }
}

export function createItemForKind(
  // 'line' is not a kind of its own: it creates an open polygon.
  kind: Exclude<CanvasLeafKind, 'image' | 'generator'> | 'line',
  x: number,
  y: number
): CanvasItem {
  const position = { x, y };
  switch (kind) {
    case 'text':
      return createTextItem(position);
    case 'rectangle':
      return createRectangleItem(position);
    case 'ellipse':
      return createEllipseItem(position);
    case 'ngon':
      return createNgonItem(position);
    case 'polygon':
      return createPolygonItem(position);
    case 'line':
      return createLineItem(position);
  }
}

export function ensureFontRegistered(
  document: ProjectDocument,
  font: DocumentFontReference
): ProjectDocument {
  return applyDocumentCommand(document, { type: 'register_font', font });
}

export function applyEditorCommand(document: ProjectDocument, command: EditorCommand): ProjectDocument {
  return reduceEditorState(createDefaultEditorState(document), toEditorAction(command)).document;
}

