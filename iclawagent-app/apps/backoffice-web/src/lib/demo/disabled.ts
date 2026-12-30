import { DEMO_MODE } from "./config";

/**
 * Spread LAST on any control that changes data: `<Button ... {...demoDisabledProps()}>`.
 * The data attribute lets globals.css restore pointer events, which Button
 * turns off when disabled, so the title tooltip still shows.
 */
export function demoDisabledProps() {
  return DEMO_MODE
    ? { disabled: true, title: "Disabled in demo", "data-demo-disabled": "" }
    : {};
}
