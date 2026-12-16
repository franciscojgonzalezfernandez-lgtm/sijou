"use client";

import { type ReactNode, useEffect } from "react";

/** The chevron next to «Publicar cambios» (publish in one language, schedule) has no name. */
const PUBLISH_OPTIONS = ".doc-controls .popup__trigger-wrap > .popup-button:not([aria-label])";
/** «Versiones 20»: Payload names the tab «Versiones», without the count it shows. */
const VERSIONS_TAB = "a.doc-tab[aria-label]";
/** The dashboard breadcrumb (edit layout, reset) is a react-select with an unnamed input. */
const DASHBOARD_SELECT = ".dashboard-breadcrumb-select input[role='combobox']:not([aria-label])";
/** Its chevron is aria-hidden yet a focusable button; the input already opens the menu. */
const DASHBOARD_CHEVRON = ".dashboard-breadcrumb-select .dropdown-indicator[aria-hidden='true']";

function patch(root: ParentNode) {
  for (const button of root.querySelectorAll(PUBLISH_OPTIONS)) {
    button.setAttribute("aria-label", "Más opciones de publicación");
  }
  for (const input of root.querySelectorAll(DASHBOARD_SELECT)) {
    input.setAttribute("aria-label", "Panel de Control");
  }
  for (const chevron of root.querySelectorAll(DASHBOARD_CHEVRON)) {
    chevron.setAttribute("tabindex", "-1");
  }
  for (const tab of root.querySelectorAll(VERSIONS_TAB)) {
    // WCAG 2.5.3: the name must contain the visible text; the content is the right name.
    if (tab.textContent?.trim() !== tab.getAttribute("aria-label"))
      tab.removeAttribute("aria-label");
  }
}

/**
 * Names the admin controls Payload leaves without one (F-024, constitution II: axe at zero) on
 * every admin page, also those rendered after navigation.
 */
export function AccessibleControls({ children }: { children?: ReactNode }) {
  useEffect(() => {
    patch(document);
    const observer = new MutationObserver(() => patch(document));
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return children;
}
