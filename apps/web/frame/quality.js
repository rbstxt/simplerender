/** How well videos are encoded: with the same loss everywhere, so that a simple picture takes little space. */
/** H.264's quantizer. No difference is seen beside almost none (5), at about half the size that a bitrate for difficult pictures took. */
export const LOSS = 23;
const WORST = 40;

/**
 * Pictures like snow on a television would take any amount: past `most` bits per second the loss grows, and it goes back once there is room.
 * @returns {{loss: () => number, took: (bytes: number) => void}} what the next frame gets, and what an encoded one took
 */
export function createBudget({ fps, most }) {
  const recent = [], length = Math.max(1, Math.round(fps / 2));
  let sum = 0, loss = LOSS;
  return {
    loss: () => Math.round(loss),
    took(bytes) {
      recent.push(bytes);
      sum += bytes;
      if (recent.length > length) sum -= recent.shift();
      if (recent.length < length / 4) return; // the first frame is always large
      const rate = sum * 8 / recent.length * fps;
      loss = Math.min(WORST, Math.max(LOSS, loss + (rate > most ? .5 : rate < most * .75 ? -.25 : 0)));
    },
  };
}
