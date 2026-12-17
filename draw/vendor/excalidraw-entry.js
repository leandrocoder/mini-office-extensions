// What renderer.js uses from React and Excalidraw. Built into excalidraw/ by build.js (README.md).
export { createElement } from 'react';
export { createRoot } from 'react-dom/client';
export {
  Excalidraw,
  MainMenu,
  CaptureUpdateAction,
  exportScene,
  hashElementsVersion,
  reconcileElements,
  restoreElements,
  serializeAsJSON,
} from '@excalidraw/excalidraw';
