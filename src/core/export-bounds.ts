import { hasPaint } from "./paint.js";
import { firstChildIsMask } from "./group-mask.js";
import {
  ancestorMatrix,
  localContentBox,
  multiply,
  nodeLocalMatrix,
  transformBox,
  type Box,
} from "./transform.js";
import type { DesignNode, Effect, Frame } from "./types.js";

export type { Box };

export class ExportSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportSelectionError";
  }
}

export function selectedSubtree(
  frame: Frame,
  nodeIds: string[],
): Array<{ node: DesignNode; ancestors: DesignNode[] }> {
  const idSet = new Set(nodeIds);
  const out: Array<{ node: DesignNode; ancestors: DesignNode[] }> = [];
  const walk = (nodes: DesignNode[], ancestors: DesignNode[]) => {
    for (const node of nodes) {
      if (idSet.has(node.id)) out.push({ node, ancestors });
      else if (node.type === "group") walk(node.children, [...ancestors, node]);
    }
  };
  walk(frame.children, []);
  return out;
}

export function unionBoxes(boxes: Box[]): Box | null {
  const valid = boxes.filter((box) => Number.isFinite(box.minX));
  if (valid.length === 0) return null;
  return {
    minX: Math.min(...valid.map((box) => box.minX)),
    minY: Math.min(...valid.map((box) => box.minY)),
    maxX: Math.max(...valid.map((box) => box.maxX)),
    maxY: Math.max(...valid.map((box) => box.maxY)),
  };
}

function expandUniform(box: Box, pad: number): Box {
  if (!(pad > 0)) return box;
  return {
    minX: box.minX - pad,
    minY: box.minY - pad,
    maxX: box.maxX + pad,
    maxY: box.maxY + pad,
  };
}

function strokeOutset(node: DesignNode): number {
  if (!("stroke" in node) || !hasPaint(node.stroke) || !(node.strokeWidth > 0)) return 0;
  if (node.type === "path" && node.widthProfile && node.widthProfile.length >= 2) {
    return (node.strokeWidth * Math.max(...node.widthProfile)) / 2;
  }
  const align = node.strokeAlign ?? "center";
  if (align === "inside") return 0;
  if (align === "outside") return node.strokeWidth;
  return node.strokeWidth / 2;
}

function expandEffects(box: Box, effects: Effect[] | undefined): Box {
  if (!effects?.length) return box;
  let out = box;
  for (const effect of effects) {
    if (effect.type === "dropShadow") {
      const spread = effect.spread ?? 0;
      const blur = effect.blur * 3;
      out = {
        minX: Math.min(out.minX, box.minX + effect.x - blur - spread),
        minY: Math.min(out.minY, box.minY + effect.y - blur - spread),
        maxX: Math.max(out.maxX, box.maxX + effect.x + blur + spread),
        maxY: Math.max(out.maxY, box.maxY + effect.y + blur + spread),
      };
    } else if (effect.type === "outerGlow") {
      out = expandUniform(out, effect.blur * 3 + (effect.spread ?? 0));
    } else if (effect.type === "layerBlur") {
      out = expandUniform(out, effect.blur * 3);
    } else if (effect.type === "outerStroke") {
      out = expandUniform(out, effect.width);
    }
  }
  return out;
}

export function visualBoxLocal(node: DesignNode): Box | null {
  if (!node.visible) return null;
  let box: Box;
  if (node.type === "group") {
    if (firstChildIsMask(node)) {
      box = visualBoxInParent(node.children[0]) ?? { minX: 0, minY: 0, maxX: node.width, maxY: node.height };
    } else {
      const kids = node.children
        .map((child) => visualBoxInParent(child))
        .filter((item): item is Box => Boolean(item));
      box = unionBoxes(kids) ?? { minX: 0, minY: 0, maxX: node.width, maxY: node.height };
    }
    if (node.outline && hasPaint(node.outline.stroke) && node.outline.strokeWidth > 0) {
      box = expandUniform(box, node.outline.strokeWidth);
    }
  } else {
    box = expandUniform(localContentBox(node), strokeOutset(node));
  }
  return expandEffects(box, node.effects);
}

export function visualBoxInParent(node: DesignNode): Box | null {
  const local = visualBoxLocal(node);
  if (!local) return null;
  return transformBox(local, nodeLocalMatrix(node));
}

export function visualBoxInFrame(node: DesignNode, ancestors: DesignNode[]): Box | null {
  const local = visualBoxLocal(node);
  if (!local) return null;
  return transformBox(local, multiply(ancestorMatrix(ancestors), nodeLocalMatrix(node)));
}

export interface ExportCanvasBox extends Box {
  width: number;
  height: number;
}

export function frameCanvasBox(frame: Frame): ExportCanvasBox {
  return { minX: 0, minY: 0, maxX: frame.width, maxY: frame.height, width: frame.width, height: frame.height };
}

export function exportCanvasBox(frame: Frame, nodeIds?: string[]): ExportCanvasBox {
  if (!nodeIds?.length) return frameCanvasBox(frame);
  const selected = selectedSubtree(frame, nodeIds);
  const union = unionBoxes(
    selected
      .map(({ node, ancestors }) => visualBoxInFrame(node, ancestors))
      .filter((item): item is Box => Boolean(item)),
  );
  if (!union) {
    throw new ExportSelectionError("No exportable selection");
  }
  const width = union.maxX - union.minX;
  const height = union.maxY - union.minY;
  if (!(width > 0) || !(height > 0)) {
    throw new ExportSelectionError("Selection has zero width or height");
  }
  return { ...union, width, height };
}
