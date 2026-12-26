export function keyboardViewport(input: {
  layoutHeight: number;
  visibleHeight: number;
  offsetTop: number;
  scale: number;
  editing: boolean;
}) {
  const inset = Math.max(
    0,
    input.layoutHeight - input.visibleHeight - input.offsetTop,
  );
  const open = input.editing && input.scale <= 1.05 && inset > 120;
  return {
    open,
    inset: open ? inset : 0,
    height: Math.max(180, input.visibleHeight),
  };
}
