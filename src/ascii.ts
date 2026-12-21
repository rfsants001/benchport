// Software rasterizer for the tour. Each glyph has a depth, so hidden faces
// stay hidden as the stack rotates. Portrait pixels compensate for monospace cells.
const W = 66,
  H = 26;
const ramp = ".:;+ox%#@";
export function frame(scene: number, time: number) {
  const pixels = Array<string>(W * H).fill(" ");
  const depth = new Float32Array(W * H).fill(-Infinity);
  const angle = 0.64 + time * 0.5,
    tilt = 0.46 + 0.12 * Math.sin(time * 0.8);
  const c = Math.cos(angle),
    s = Math.sin(angle),
    ct = Math.cos(tilt),
    st = Math.sin(tilt);
  function dot(x: number, y: number, z: number, ink: string) {
    const u = x * c - z * s,
      v = x * s + z * c;
    const d = v * ct - y * st;
    const scale = 54 / (7 - d);
    const col = Math.round(W / 2 + u * scale * 2.05),
      row = Math.round(H / 2 - (y * ct + v * st) * scale);
    const i = row * W + col;
    if (row >= 0 && row < H && col >= 0 && col < W && depth[i] < d) {
      depth[i] = d;
      pixels[i] = ink;
    }
  }
  function block(cx: number, cy: number, cz: number, w: number, h: number, l: number) {
    const sizes = [w, h, l];
    for (let face = 0; face < 3; face++) {
      const a = (face + 1) % 3,
        b = (face + 2) % 3;
      const steps = Math.ceil(sizes[a] * 28),
        rows = Math.ceil(sizes[b] * 28);
      for (const dir of [-1, 1]) {
        const light = dir * [s * ct, -st, c * ct][face];
        if (light <= 0) continue;
        const coords = [0, 0, 0];
        coords[face] = dir * sizes[face];
        for (let i = 0; i <= steps; i++)
          for (let j = 0; j <= rows; j++) {
            coords[a] = ((2 * i) / steps - 1) * sizes[a];
            coords[b] = ((2 * j) / rows - 1) * sizes[b];
            const edge = i === 0 || j === 0 || i === steps || j === rows;
            dot(
              cx + coords[0],
              cy + coords[1],
              cz + coords[2],
              edge ? "#" : ramp[Math.floor(light * 5) + ((i + j) % 7 === 0 ? 1 : 0)],
            );
          }
      }
    }
  }
  switch (scene) {
    case 0:
      for (const i of [-1, 0, 1]) block(0, i * (0.62 + 0.08 * Math.sin(time * 2)), 0, 0.88, 0.15, 0.88);
      break;
    case 1:
      for (const i of [-1, 1])
        for (const j of [-1, 1]) block(i * 0.57, 0.24 * Math.sin(time * 2 + i + j), j * 0.57, 0.44, 0.51, 0.44);
      break;
    case 2:
      for (let i = 0; i < 5; i++) {
        const h = 0.52 + 0.32 * Math.sin(time * 2 + i * 1.4);
        block(0.45 * (i - 2), h - 0.74, 0, 0.17, h, 0.35);
      }
      break;
    default:
      for (let i = 0; i < 170; i++)
        for (let j = 0; j < 56; j++) {
          const a = (i * Math.PI) / 85,
            b = (j * Math.PI) / 28,
            ring = 0.9 + 0.32 * Math.cos(b);
          dot(
            Math.sin(a) * ring,
            Math.sin(b) * 0.32,
            Math.cos(a) * ring,
            ramp[Math.round(4 + 3.7 * Math.cos(b + time) * Math.sin(a))],
          );
        }
  }
  return Array.from({ length: H }, (_, i) => pixels.slice(i * W, (i + 1) * W).join("")).join("\n");
}
