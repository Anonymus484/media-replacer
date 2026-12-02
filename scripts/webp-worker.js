self.onmessage = async function(e) {
  const { id, imageBitmap, quality, maxSize, maxPixels } = e.data;

  try {
    let width = imageBitmap.width;
    let height = imageBitmap.height;

    if (maxSize && maxSize > 0) {
      if (width > maxSize || height > maxSize) {
        const ratio = Math.min(maxSize / width, maxSize / height);
        width = Math.floor(width * ratio);
        height = Math.floor(height * ratio);
      }
    }

    if (maxPixels && maxPixels > 0 && width * height > maxPixels) {
      const ratio = Math.sqrt(maxPixels / (width * height));
      width = Math.floor(width * ratio);
      height = Math.floor(height * ratio);
    }

    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    
    ctx.drawImage(imageBitmap, 0, 0, width, height);
    
    imageBitmap.close();

    const blob = await canvas.convertToBlob({
      type: 'image/webp',
      quality: quality
    });

    self.postMessage({ id, success: true, blob });
  } catch (error) {
    self.postMessage({ id, success: false, error: error.message });
  }
};
