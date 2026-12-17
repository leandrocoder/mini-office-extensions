// What renderer.js uses from React and Excalidraw. Built into excalidraw/ by build.js (README.md).
export { createElement } from 'react';
export { createRoot } from 'react-dom/client';
export {
  Excalidraw,
  MainMenu,
  CaptureUpdateAction,
  exportToCanvas,
  hashElementsVersion,
  loadFromBlob,
  reconcileElements,
  restoreElements,
  serializeAsJSON,
} from '@excalidraw/excalidraw';
