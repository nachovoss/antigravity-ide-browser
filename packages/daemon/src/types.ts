export type ViewportPreset = 'fit' | 'desktop' | 'tablet' | 'mobile' | 'custom';

export interface ViewportState {
  width: number;
  height: number;
  preset: ViewportPreset;
}

export interface TabState {
  id: string;
  ownerWindowId?: string;
  ephemeral: boolean;
  url: string;
  title: string;
  favicon?: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  viewport: ViewportState;
  pickMode: boolean;
  agentBusy: boolean;
  agentAction?: string;
}

export interface ConsoleEntry {
  id: string;
  tabId: string;
  level: 'log' | 'info' | 'warn' | 'error' | 'debug';
  text: string;
  timestamp: number;
  url?: string;
  line?: number;
  column?: number;
}

export interface NetworkEntry {
  id: string;
  tabId: string;
  method: string;
  url: string;
  resourceType: string;
  status?: number;
  statusText?: string;
  failed: boolean;
  failureText?: string;
  startedAt: number;
  durationMs?: number;
}

export interface ElementRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PickedElement {
  tabId: string;
  tagName: string;
  id?: string;
  className?: string;
  cssSelector: string;
  role?: string;
  ariaLabel?: string;
  text: string;
  attributes: Record<string, string>;
  rect: ElementRect;
  outerHTML: string;
  url: string;
  pageTitle: string;
  screenshotBase64?: string;
  timestamp: number;
}

export interface DaemonInfo {
  pid: number;
  port: number;
  token: string;
  startedAt: number;
  version: string;
}

export interface MouseInputEvent {
  type: 'mousePressed' | 'mouseReleased' | 'mouseMoved' | 'mouseWheel';
  x: number;
  y: number;
  button?: 'none' | 'left' | 'right' | 'middle';
  clickCount?: number;
  deltaX?: number;
  deltaY?: number;
  modifiers?: number;
}

export interface KeyInputEvent {
  type: 'keyDown' | 'keyUp' | 'char';
  key: string;
  code?: string;
  text?: string;
  keyCode?: number;
  modifiers?: number;
}

export const VIEWPORT_PRESETS: Record<Exclude<ViewportPreset, 'fit' | 'custom'>, { width: number; height: number }> = {
  desktop: { width: 1280, height: 800 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};
