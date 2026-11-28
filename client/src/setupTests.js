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
