// Stands in for `pica` and `image-blob-reduce`, which Excalidraw uses to shrink big pictures: they
// load the picture from a blob: address, and the window's Content Security Policy blocks those.
// Same calls (the ones Excalidraw makes), drawn with a canvas.
const toBlob = (canvas, type, quality) =>
  new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be resized'))), type, quality));

export default function resizer() {
  return {
    pica: { toBlob },
    _create_blob(env) {
      return toBlob(env.out_canvas, env.blob.type).then((blob) => Object.assign(env, { out_blob: blob }));
    },
    async toBlob(blob, { max = Infinity } = {}) {
      const image = await createImageBitmap(blob);
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      image.close();
      return (await this._create_blob({ blob, out_canvas: canvas })).out_blob;
    },
  };
}
