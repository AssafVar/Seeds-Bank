// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import "@testing-library/jest-dom";
import { installMatchMedia, resetMatchMedia } from "./test-utils/mockMatchMedia";

// jsdom doesn't implement matchMedia. The controllable stub evaluates
// min/max-width queries against a fake viewport (default 1280px wide, light
// colour scheme); tests change it with setViewport() / setPrefersDark().
beforeEach(() => {
  resetMatchMedia();
  installMatchMedia();
});

// Older jsdom has no Blob.arrayBuffer(); the photo queue reads a shrunk picture's bytes with it.
if (typeof Blob !== "undefined" && !Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer() {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}
