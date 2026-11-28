export type IconAction = "primary" | "secondary";
export type PanelName = "chat" | "tasks";

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export function panelAfterAction(
  activePanel: PanelName | null,
  action: IconAction,
): PanelName | null {
  if (activePanel) return null;
  return action === "primary" ? "chat" : "tasks";
}

export function clampWindow(bounds: Rectangle, workArea: Rectangle): Rectangle {
  const width = Math.min(bounds.width, workArea.width);
  const height = Math.min(bounds.height, workArea.height);
  return {
    x: clamp(bounds.x, workArea.x, workArea.x + workArea.width - width),
    y: clamp(bounds.y, workArea.y, workArea.y + workArea.height - height),
    width,
    height,
  };
}

export function positionPanel(
  icon: Rectangle,
  panel: Size,
  workArea: Rectangle,
  gap = 12,
): Rectangle {
  const spaces = {
    right: workArea.x + workArea.width - (icon.x + icon.width) - gap,
    left: icon.x - workArea.x - gap,
    below: workArea.y + workArea.height - (icon.y + icon.height) - gap,
    above: icon.y - workArea.y - gap,
  };
  const candidates = [
    {
      side: "right",
      fits: spaces.right >= panel.width,
      score: spaces.right / panel.width,
      bounds: {
        x: icon.x + icon.width + gap,
        y: icon.y + (icon.height - panel.height) / 2,
        ...panel,
      },
    },
    {
      side: "left",
      fits: spaces.left >= panel.width,
      score: spaces.left / panel.width,
      bounds: {
        x: icon.x - panel.width - gap,
        y: icon.y + (icon.height - panel.height) / 2,
        ...panel,
      },
    },
    {
      side: "below",
      fits: spaces.below >= panel.height,
      score: spaces.below / panel.height,
      bounds: {
        x: icon.x + (icon.width - panel.width) / 2,
        y: icon.y + icon.height + gap,
        ...panel,
      },
    },
    {
      side: "above",
      fits: spaces.above >= panel.height,
      score: spaces.above / panel.height,
      bounds: {
        x: icon.x + (icon.width - panel.width) / 2,
        y: icon.y - panel.height - gap,
        ...panel,
      },
    },
  ];
  const selected =
    candidates.find((candidate) => candidate.fits) ??
    candidates.reduce((best, candidate) => (candidate.score > best.score ? candidate : best));
  void selected.side;
  return clampWindow(roundRectangle(selected.bounds), workArea);
}

function roundRectangle(rectangle: Rectangle): Rectangle {
  return {
    x: Math.round(rectangle.x),
    y: Math.round(rectangle.y),
    width: Math.round(rectangle.width),
    height: Math.round(rectangle.height),
  };
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}
