// @ts-check
// A screen in the browser: blitted to a canvas one pixel for one (CSS scales it, pixelated, so the
// pixels stay square at any size), redrawn by a loop at a few frames a second, and a pointer read
// back in the screen's own pixels.

/** @type {WeakMap<string[], Uint32Array>} */
const WORDS = new WeakMap();
/** A palette as one 32-bit word a colour, its bytes red, green, blue, opaque, as a canvas's image
 *  holds a pixel: built through the bytes, so the machine's byte order never matters. */
const words = (/** @type {string[]} */ palette) => {
  let out = WORDS.get(palette);
  if (!out) {
    out = new Uint32Array(palette.length);
    const bytes = new Uint8Array(out.buffer);
    palette.forEach((c, k) => bytes.set([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).concat(255), 4 * k));
    WORDS.set(palette, out);
  }
  return out;
};

/** @type {WeakMap<object, {img: ImageData, out: Uint32Array}>} */
const IMAGES = new WeakMap();

/** Draws `scr` on `canvas` through `palette`: one word a pixel into an image made once a canvas.
 *  Nothing is made a pixel: a view a pixel (230 400 at 640 x 360, 60 times a second) left Firefox's
 *  collector pausing for seconds at a time. */
export function blit(/** @type {{w: number, h: number, px: Uint8Array}} */ scr, /** @type {HTMLCanvasElement} */ canvas, /** @type {string[]} */ palette) {
  if (canvas.width !== scr.w || canvas.height !== scr.h) (canvas.width = scr.w), (canvas.height = scr.h);
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  let held = IMAGES.get(canvas);
  if (!held || held.img.width !== scr.w || held.img.height !== scr.h) {
    const img = ctx.createImageData(scr.w, scr.h);
    IMAGES.set(canvas, (held = { img, out: new Uint32Array(img.data.buffer) }));
  }
  const { img, out } = held, lut = words(palette), px = scr.px;
  for (let i = 0; i < px.length; i++) out[i] = lut[px[i]];
  ctx.putImageData(img, 0, 0);
}

/** Calls `frame(tick)` `fps` times a second, tick counting from 0; returns the stop. */
export function loop(/** @type {(tick: number) => void} */ frame, fps = 10) {
  let tick = 0;
  const id = setInterval(() => frame(tick++), 1000 / fps);
  return () => clearInterval(id);
}

/** The screen pixel under a pointer event on the canvas, its picture fitted inside its box and
 *  centred (CSS object-fit: contain). */
export function at(/** @type {MouseEvent} */ e, /** @type {HTMLCanvasElement} */ canvas) {
  const r = canvas.getBoundingClientRect(), k = Math.min(r.width / canvas.width, r.height / canvas.height);
  const x0 = r.left + (r.width - k * canvas.width) / 2, y0 = r.top + (r.height - k * canvas.height) / 2;
  return [Math.floor((e.clientX - x0) / k), Math.floor((e.clientY - y0) / k)];
}
