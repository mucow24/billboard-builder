import { normalizeCanvasDimension, normalizeProjectDocument } from '../document/documentNormalizer';
import { drawnFontFamiliesOf } from '../document/boldWeight';
import { keepIfSame } from '../document/keepIdentity';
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
  DocumentFontReference,
  ProjectDocument,
  UploadedFont,
} from '../document/documentTypes';
import {
  createDefaultHistoryState,
  createDefaultSessionState,
  type EditorState,
  type SessionState,
} from './editorState';
import { normalizeSelectionForNodes } from './selectionOps';
import type { EditorAction, TransactionStep } from './editorActions';

type SelectionAction = Extract<EditorAction, { type: 'select_nodes' }>;
type SessionAction = Extract<
  EditorAction,
  { type: 'set_active_tool' | 'set_available_fonts' | 'set_missing_font_families' | 'set_selected_polygon_vertex' }
>;
type HistoryAction = Extract<EditorAction, { type: 'undo' | 'redo' }>;
type InteractionAction = Extract<EditorAction, { type: 'begin_interaction' | 'commit_interaction' }>;
type TransactionAction = Extract<EditorAction, { type: 'transaction' }>;
/** Every other action changes the document. */
type DocumentAction = Exclude<
  EditorAction,
  SelectionAction | SessionAction | HistoryAction | InteractionAction | TransactionAction
>;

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

function applyDocumentCommandWithEffects(
  document: ProjectDocument,
  command: DocumentAction
): DocumentCommandResult {
  const currentDocument = normalizeProjectDocument(document);
  let result: DocumentCommandResult;

  switch (command.type) {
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
        nextDocument: normalizeProjectDocument(command.document),
      };
      break;
    case 'replace_document':
      result = {
        nextDocument: normalizeProjectDocument(command.document),
        selectionOverride: [],
      };
      break;
  }

  // A command that changed nothing gives back the document it was given.
  return {
    ...result,
    nextDocument: keepIfSame(document, normalizeProjectDocument(result.nextDocument)),
  };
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
 * Whether two documents hold the same values. A command that changes nothing
 * returns the document it was given, but identity cannot tell an edit that
 * went somewhere and came back, such as typing that ends at the text it
 * started from, or a transaction whose steps undo each other. Such an edit
 * records no undo step. A key set to `undefined` equals a missing one.
 *
 * Not `isSameValue` (`document/keepIdentity.ts`), which decides whether the
 * normalizer and the scene-graph operations may hand back the old object: that
 * one counts key order and a key holding `undefined`, and tells 0 from -0;
 * this one does none of the three. So an edit that only reorders keys makes a
 * new object but no undo step. Merging the two would change one or the other.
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

function isHistoryWorthyDocumentCommand(command: DocumentAction): boolean {
  return command.type !== 'register_font';
}

function reduceDocumentAction(
  state: EditorState,
  action: DocumentAction,
  options: { suppressHistory?: boolean } = {}
): EditorState {
  const commandResult = applyDocumentCommandWithEffects(state.document, action);
  const nextSession = applyDocumentSelectionEffects(state.session, commandResult);

  if (action.type === 'load_document') {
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
      !isHistoryWorthyDocumentCommand(action) ||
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
      selectedNodeIds: normalizeSelectionForDocument(action.nodeIds, state.document),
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
    case 'set_available_fonts':
      // The font registry's list (`fontList`), replaced whole when it changes.
      return action.fonts === state.session.availableFonts
        ? state
        : { ...state, session: { ...state.session, availableFonts: action.fonts } };
    case 'set_missing_font_families':
      return {
        ...state,
        session: { ...state.session, missingFontFamilies: action.families },
      };
    case 'set_selected_polygon_vertex':
      return {
        ...state,
        session: { ...state.session, selectedPolygonVertex: action.selection },
      };
  }
}

/**
 * One action that is not a history, interaction or transaction action; a
 * document change records no undo step of its own with `suppressHistory`.
 * `historyWorthy` says whether it is a document change worth an undo step.
 */
function reduceStep(
  state: EditorState,
  action: TransactionStep | Extract<EditorAction, { type: 'load_document' }>,
  options: { suppressHistory?: boolean } = {}
): { state: EditorState; historyWorthy: boolean } {
  switch (action.type) {
    case 'select_nodes':
      return { state: reduceSelectionAction(state, action), historyWorthy: false };
    case 'set_active_tool':
    case 'set_available_fonts':
    case 'set_missing_font_families':
    case 'set_selected_polygon_vertex':
      return { state: reduceSessionAction(state, action), historyWorthy: false };
    default:
      return {
        state: reduceDocumentAction(state, action, options),
        historyWorthy: isHistoryWorthyDocumentCommand(action),
      };
  }
}

function reduceTransactionAction(state: EditorState, action: TransactionAction): EditorState {
  let nextState = state;
  let historyWorthy = false;
  for (const step of action.actions) {
    const result = reduceStep(nextState, step, { suppressHistory: true });
    nextState = result.state;
    historyWorthy ||= result.historyWorthy;
  }

  if (state.interactionSnapshot !== null) {
    return nextState;
  }

  if (!historyWorthy || sameValue(state.document, nextState.document)) {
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
    case 'begin_interaction': {
      // Double-begin guard: if already mid-interaction, keep the original snapshot.
      if (state.interactionSnapshot !== null) {
        return state;
      }
      return { ...state, interactionSnapshot: state.document };
    }
    case 'commit_interaction': {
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
 * 3. A reference to a bundled heavier weight that bold text is no longer drawn
 *    in goes once the weight it is drawn in has loaded
 *    (`withoutUndrawnBundledWeights`), so the references do not depend on the
 *    order the bundled fonts load in.
 *
 * Running after every action also covers a font that is uploaded while text
 * already uses its family.
 */
function reconcileFontReferences(state: EditorState): EditorState {
  const { availableFonts } = state.session;
  if (availableFonts.length === 0) {
    return state;
  }
  const drawnFamilies = new Set<string>();
  for (const item of state.document.nodes.flatMap(collectLeafItems)) {
    if (item.kind === 'text') {
      for (const family of drawnFontFamiliesOf(item, availableFonts)) {
        drawnFamilies.add(family);
      }
    }
  }

  const fonts = withoutUndrawnBundledWeights(state.document.fonts, drawnFamilies, availableFonts);
  const referencedFamilies = new Set(fonts.map((font) => font.family));
  const added: DocumentFontReference[] = [];

  for (const family of drawnFamilies) {
    if (referencedFamilies.has(family)) {
      continue;
    }
    const firstFile = availableFonts.find((font) => font.family === family);
    if (firstFile) {
      referencedFamilies.add(firstFile.family);
      added.push(toFontReference(firstFile));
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

  if (added.length === 0 && fonts === state.document.fonts) {
    return state;
  }
  return {
    ...state,
    document: { ...state.document, fonts: [...fonts, ...added] },
  };
}

/**
 * `fonts` without the references to bundled families that have loaded and that
 * no text is drawn with (`fonts` itself where there are none).
 *
 * Such a reference is one to a heavier weight that bold text was drawn in
 * while it was the nearest weight of its typeface in, until the weight it is
 * drawn in now loaded: bold Barlow is drawn in Barlow Black only until
 * Barlow's own Bold is in. The document no longer needs it, and keeping it
 * would make what a document saves depend on the order its fonts loaded in.
 * (Every other reference to a family no text uses is gone already: the
 * document normalizer drops them, by name, see `fontFamilyUseOf`.)
 *
 * A weight that has not loaded yet keeps its reference: it may be the one the
 * bold is drawn in once it is in, and dropping it until then would change the
 * document back and forth while the fonts load. An uploaded file keeps its
 * reference too: it is the user's own file, which storage keeps only while
 * something references it, and loading fonts is no edit of theirs.
 */
function withoutUndrawnBundledWeights(
  fonts: DocumentFontReference[],
  drawnFamilies: ReadonlySet<string>,
  availableFonts: readonly UploadedFont[],
): DocumentFontReference[] {
  const isUndrawn = (font: DocumentFontReference) =>
    font.kind === 'bundled' &&
    !drawnFamilies.has(font.family) &&
    availableFonts.some((available) => available.family === font.family);
  // After every action: only a reference to a family no text is drawn with costs a look at the list.
  return fonts.some(isUndrawn) ? fonts.filter((font) => !isUndrawn(font)) : fonts;
}

export function reduceEditorState(state: EditorState, action: EditorAction): EditorState {
  const next = reduceEditorStateForAction(state, action);
  return reconcilePolygonVertexSelection(
    reconcileFontReferences(
      action.type === 'undo' || action.type === 'redo'
        ? dropVertexSelectionOnCountChange(state, next)
        : next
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
  switch (action.type) {
    case 'transaction':
      return reduceTransactionAction(state, action);
    case 'begin_interaction':
    case 'commit_interaction':
      return reduceInteractionAction(state, action);
    case 'undo':
    case 'redo':
      return reduceHistoryAction(state, action);
    default:
      return reduceStep(state, action).state;
  }
}

function reduceHistoryAction(state: EditorState, action: HistoryAction): EditorState {
  // Undo/redo while mid-interaction would corrupt the snapshot's meaning —
  // silently ignore so the drag can complete normally.
  if (state.interactionSnapshot !== null) {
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
  }
}
