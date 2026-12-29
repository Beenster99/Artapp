// Makes the paper and brush textures away from the drawing, so nothing stops while they are worked out.
import { heightMap } from './textures.js';
onmessage = ({ data }) => { for (const name of data) { const px = heightMap(name); postMessage({ name, px }, [px.buffer]); } };
