export interface Point {
  x: number;
  y: number;
}

export function toRadians(rotation: number) {
  return (rotation * Math.PI) / 180;
}

export function rotateVector(point: Point, rotation: number): Point {
  const angle = toRadians(rotation);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  return {
    x: point.x * cos - point.y * sin,
    y: point.x * sin + point.y * cos,
  };
}

export function stageToLocal(
  point: Point,
  origin: Point,
  rotation: number
): Point {
  return rotateVector(
    {
      x: point.x - origin.x,
      y: point.y - origin.y,
    },
    -rotation
  );
}

export function localToStage(
  point: Point,
  origin: Point,
  rotation: number
): Point {
  const rotated = rotateVector(point, rotation);
  return {
    x: origin.x + rotated.x,
    y: origin.y + rotated.y,
  };
}

/** A stage point turned by `degrees` about `center`, as a group rotate turns its items. */
export function rotatePoint(point: Point, center: Point, degrees: number): Point {
  const radians = toRadians(degrees);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return {
    x: center.x + dx * cos - dy * sin,
    y: center.y + dx * sin + dy * cos,
  };
}

/** Maps a point proportionally from one axis-aligned rect into another. */
export function scaleRectPoint(
  point: Point,
  from: { x: number; y: number; width: number; height: number },
  to: { x: number; y: number; width: number; height: number }
): Point {
  const safeWidth = Math.max(from.width, 1);
  const safeHeight = Math.max(from.height, 1);
  return {
    x: to.x + ((point.x - from.x) / safeWidth) * to.width,
    y: to.y + ((point.y - from.y) / safeHeight) * to.height,
  };
}
