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
