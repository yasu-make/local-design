export type NodeType = "rect" | "ellipse" | "line" | "path" | "text" | "image" | "group";

export interface Paint {
  color: string | null;
  width?: number;
}

export interface BaseNode {
  id: string;
  name: string;
  type: NodeType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
}

export interface RectNode extends BaseNode {
  type: "rect";
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  cornerRadius: number;
}

export interface EllipseNode extends BaseNode {
  type: "ellipse";
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}

export interface LineNode extends BaseNode {
  type: "line";
  fill: null;
  stroke: string | null;
  strokeWidth: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PathNode extends BaseNode {
  type: "path";
  d: string;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}

export interface TextNode extends BaseNode {
  type: "text";
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
}

export interface ImageNode extends BaseNode {
  type: "image";
  src: string;
  fill: null;
  stroke: string | null;
  strokeWidth: number;
}

export interface GroupNode extends BaseNode {
  type: "group";
  children: DesignNode[];
  fill: null;
  stroke: null;
  strokeWidth: number;
}

export type DesignNode =
  | RectNode
  | EllipseNode
  | LineNode
  | PathNode
  | TextNode
  | ImageNode
  | GroupNode;

export interface Frame {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string | null;
  children: DesignNode[];
}

export interface Page {
  id: string;
  name: string;
  frames: Frame[];
}

export interface DesignDocument {
  version: number;
  name: string;
  revision: number;
  pages: Page[];
}

export interface NodePatch {
  id: string;
  [key: string]: unknown;
}

export interface ExportOptions {
  frameId?: string;
  nodeIds?: string[];
  scale?: number;
  transparent?: boolean;
  outPath: string;
}

export interface AddNodeInput {
  type: NodeType;
  parentId?: string;
  name?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  opacity?: number;
  visible?: boolean;
  locked?: boolean;
  fill?: string | null;
  stroke?: string | null;
  strokeWidth?: number;
  cornerRadius?: number;
  d?: string;
  content?: string;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  src?: string;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  children?: AddNodeInput[];
}
