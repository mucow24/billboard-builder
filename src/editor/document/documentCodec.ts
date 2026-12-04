import type { CanvasNode, ProjectDocument } from './documentTypes';
import type { CanvasNodeFileV2, ProjectFileV2 } from './documentFileDto';
import { isGroupNode } from './sceneGraph';

function toFileNode(node: CanvasNode): CanvasNodeFileV2 {
  if (isGroupNode(node)) {
    return {
      ...node,
      children: node.children.map(toFileNode),
    };
  }
  const { zIndex: ignoredZIndex, ...fileNode } = node;
  void ignoredZIndex;
  return fileNode;
}

export function documentToFileDto(document: ProjectDocument): ProjectFileV2 {
  return {
    version: 2,
    name: document.name,
    canvas: document.canvas,
    background: document.background,
    nodes: document.nodes.map(toFileNode),
    fonts: document.fonts,
  };
}
