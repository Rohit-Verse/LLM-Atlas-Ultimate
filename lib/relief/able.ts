/** No context at all beats one that a processor draws by itself: such a machine gets the words without the land. */
export const HOW: WebGLContextAttributes = { antialias: true, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true };

let able: boolean | undefined;
/** Whether this machine can draw a landscape fast enough to be worth it. */
export function canDraw(): boolean {
  if (able === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2", HOW);
    able = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return able;
}
