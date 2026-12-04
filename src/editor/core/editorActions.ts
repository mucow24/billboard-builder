import type {
  CanvasItem,
  CanvasNode,
  CanvasSize,
  CanvasTool,
  DocumentFontReference,
  GroupNode,
  ProjectDocument,
  ReorderMode,
  UploadedFont,
} from '../document/documentTypes';
import type { PolygonVertexSelection } from './editorState';

/**
 * What the editor can be asked to do, as one union keyed by `type`. The
 * reducer handles the selection, session, history, interaction and
 * transaction actions itself and sends every other one, a document change, to
 * the document reducer.
 */
export type EditorAction =
  | TransactionStep
  /** Opens a document: the history and the session start over. */
  | { type: 'load_document'; document: ProjectDocument }
  | { type: 'undo' }
  | { type: 'redo' }
  /** A canvas gesture starts: its changes become one undo step when it commits. */
  | { type: 'begin_interaction' }
  | { type: 'commit_interaction' }
  /** Several actions applied as one, recorded as a single undo step. */
  | { type: 'transaction'; actions: TransactionStep[] };

/** The actions a transaction can hold. */
export type TransactionStep =
  | { type: 'insert_nodes'; nodes: CanvasNode[]; parentId?: string; index?: number }
  | { type: 'delete_nodes'; nodeIds: string[] }
  | { type: 'update_node'; itemId: string; changes: Partial<CanvasItem> }
  | { type: 'update_group'; groupId: string; changes: Partial<Pick<GroupNode, 'name' | 'opacity' | 'locked' | 'hidden'>> }
  | { type: 'group_nodes'; nodeIds: string[] }
  | { type: 'ungroup_node'; groupId: string }
  | { type: 'set_canvas_size'; canvas: CanvasSize }
  | { type: 'set_canvas_name'; name: string }
  | { type: 'set_background'; background: string }
  | { type: 'reorder_nodes'; nodeIds: string[]; mode: ReorderMode }
  | { type: 'move_node'; nodeId: string; targetParentId: string | null; targetIndex: number }
  | { type: 'register_font'; font: DocumentFontReference }
  /** Puts another document in place as one undoable step, with nothing selected (Revert). */
  | { type: 'replace_document'; document: ProjectDocument }
  /** An empty list clears the selection. */
  | { type: 'select_nodes'; nodeIds: string[] }
  | { type: 'set_active_tool'; tool: CanvasTool }
  | { type: 'register_available_font'; font: UploadedFont }
  | { type: 'set_missing_font_families'; families: string[] }
  | { type: 'set_selected_polygon_vertex'; selection: PolygonVertexSelection | null };
