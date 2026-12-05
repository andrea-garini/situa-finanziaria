// Safari (e iOS) non supporta for await sui ReadableStream, che pdf.js usa.
if (typeof ReadableStream !== "undefined" && !ReadableStream.prototype[Symbol.asyncIterator]) {
  const iterate = async function* () {
    const reader = this.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      reader.releaseLock();
    }
  };
  ReadableStream.prototype[Symbol.asyncIterator] = iterate;
  if (!ReadableStream.prototype.values) ReadableStream.prototype.values = iterate;
}
