import { useGT } from "gt-react";
import { type MouseEvent, useState } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { readLocalApi } from "../../localApi";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { toastManager } from "../ui/toast";

const MAX_ENLARGEMENT = 3;

interface EquationSource {
  readonly latex: string;
  readonly display: boolean;
}

interface EnlargedEquation extends EquationSource {
  readonly svg: SVGSVGElement;
  readonly fontSize: number;
}

function equationSource(element: Element): EquationSource {
  const delimited = (element.getAttribute("data-markdown-copy") ?? "").trim();
  return {
    latex: delimited.slice(2, -2).trim(),
    display: element.getAttribute("data-markdown-math") === "display",
  };
}

async function equationMathMl({ latex, display }: EquationSource) {
  const { default: katex } = await import("katex");
  const markup = katex.renderToString(latex, {
    displayMode: display,
    output: "mathml",
    throwOnError: true,
    // No \href, \url, \htmlClass, or other commands that emit active HTML.
    trust: false,
    strict: "ignore",
    maxExpand: 1000,
  });
  return markup.slice(markup.indexOf("<math"), markup.lastIndexOf("</math>") + "</math>".length);
}

function enlarge(element: Element, source: EquationSource): EnlargedEquation | null {
  const drawn = element.querySelector<SVGSVGElement>(":scope > svg");
  const view = element.ownerDocument.defaultView;
  if (!drawn || !view) return null;
  const { width, height } = drawn.getBoundingClientRect();
  if (width === 0 || height === 0) return null;
  const fit = Math.min(
    MAX_ENLARGEMENT,
    (view.innerWidth * 0.8) / width,
    (view.innerHeight * 0.6) / height,
  );
  return {
    ...source,
    svg: drawn.cloneNode(true) as SVGSVGElement,
    fontSize: Number.parseFloat(view.getComputedStyle(drawn).fontSize) * Math.max(1, fit),
  };
}

/** The right-click menu of an equation; a selection keeps the message's own menu. */
export function useEquationMenu() {
  const gt = useGT();
  const [enlarged, setEnlarged] = useState<EnlargedEquation | null>(null);
  const [open, setOpen] = useState(false);

  const openEquationMenu = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const element = (event.target as Element).closest("[data-markdown-math]");
    if (!element || element.ownerDocument.getSelection()?.isCollapsed === false) return;
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const source = equationSource(element);
    // Not in its own dialog, nor in an algorithm, whose formulas are not drawn as pictures.
    const canEnlarge =
      element.closest("[data-slot=dialog-popup]") === null &&
      element.querySelector(":scope > svg") !== null;
    void api.contextMenu
      .show(
        [
          ...(canEnlarge ? [{ id: "enlarge", label: gt`Enlarge` }] : []),
          { id: "latex", label: gt`Copy LaTeX`, separatorBefore: canEnlarge },
          { id: "dollars", label: gt`Copy LaTeX with $ signs` },
          { id: "mathml", label: gt`Copy MathML` },
        ],
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      )
      .then(async (action) => {
        if (!action) return;
        if (action === "enlarge") {
          const next = enlarge(element, source);
          if (!next) return;
          setEnlarged(next);
          setOpen(true);
          return;
        }
        const { latex, display } = source;
        await writeTextToClipboard(
          action === "mathml"
            ? await equationMathMl(source)
            : action === "latex"
              ? latex
              : display
                ? `$$\n${latex}\n$$`
                : `$${latex}$`,
        );
      })
      .catch(() => {
        toastManager.add({ type: "error", title: gt`Could not copy the equation` });
      });
  };

  const equationDialog = enlarged ? (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogPopup className="w-auto max-w-full" bottomStickOnMobile={false}>
        <DialogHeader>
          <DialogTitle>{gt`Equation`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div
            ref={(node) => {
              node?.replaceChildren(enlarged.svg);
            }}
            dir="ltr"
            data-markdown-math={enlarged.display ? "display" : "inline"}
            data-markdown-copy={
              enlarged.display ? `\\[${enlarged.latex}\\]` : `\\(${enlarged.latex}\\)`
            }
            className="w-max min-w-full text-center"
            style={{ fontSize: enlarged.fontSize }}
          />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  ) : null;

  return { openEquationMenu, equationDialog };
}
