/**
 * Keeps white, gray and black as they are under the color effect, for every engine.
 *
 * Scratch gives colors without a hue some red before it turns the hue, so that the effect shows on them too:
 * white becomes slightly pink, green or blue. All engines do the same in their shaders.
 */
const FORCED = /if \((\w+)\.z < (?:minLightness|0\.055)\) \1 = vec3\([^)]*\);\s*else if \(\1\.y < (?:minSaturation|0\.09)\) \1 = vec3\([^)]*\);/g;

export const withoutTint = (shader) => shader.replace(FORCED, "");

/** Whether Scratch would tint this color, given as [r, g, b] from 0 to 1. A little more than its limits, for rounding. */
export function isGray([r, g, b]) {
  const most = Math.max(r, g, b);
  return most < 0.06 || (most - Math.min(r, g, b)) / most < 0.1;
}

/** For the shaders compiled from now on. */
export function keepGrays() {
  for (const { prototype } of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const { shaderSource } = prototype;
    prototype.shaderSource = function (shader, source) { shaderSource.call(this, shader, withoutTint(source)); };
  }
}
