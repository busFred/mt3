import { inlineMarkdownLinks } from "@t3tools/shared/inlineLinks";
import { type Editor, Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

// A link stays Markdown text in the document. It is drawn as its label until the caret touches
// it, so undo, copy and the sent prompt never see the difference.

export interface ComposerLink {
  readonly label: string;
  readonly destination: string;
}

interface DrawnLink extends ComposerLink {
  readonly id: number;
}

interface PlacedLink extends ComposerLink {
  readonly from: number;
  readonly to: number;
}

/** The elements that stand for links, which the app fills. */
export class ComposerLinkElements {
  #links: ReadonlyMap<HTMLElement, DrawnLink> = new Map();
  #lastId = 0;
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  readonly read = () => this.#links;

  add(element: HTMLElement, link: ComposerLink) {
    this.#set(new Map(this.#links).set(element, { ...link, id: (this.#lastId += 1) }));
  }
  remove(element: HTMLElement) {
    const links = new Map(this.#links);
    links.delete(element);
    this.#set(links);
  }
  #set(links: ReadonlyMap<HTMLElement, DrawnLink>) {
    this.#links = links;
    for (const listener of this.#listeners) listener();
  }
}

type BlockLink = Omit<PlacedLink, "from" | "to"> & { readonly start: number; readonly end: number };
const NO_LINKS: ReadonlyArray<BlockLink> = [];
// Blocks a change did not touch keep their node, so typing parses one line again.
const linksByBlock = new WeakMap<ProseMirrorNode, ReadonlyArray<BlockLink>>();

function blockLinks(block: ProseMirrorNode): ReadonlyArray<BlockLink> {
  const known = linksByBlock.get(block);
  if (known) return known;
  // Code and chips keep their place as one character that no link syntax matches.
  let text = "";
  block.forEach((child) => {
    const isCode = child.marks.some((mark) => mark.type.name === "code");
    text += child.isText && !isCode ? child.text! : "￼".repeat(child.nodeSize);
  });
  const links = text.includes("](") ? inlineMarkdownLinks(text) : NO_LINKS;
  linksByBlock.set(block, links);
  return links;
}

function placedLinks(doc: ProseMirrorNode): PlacedLink[] {
  const placed: PlacedLink[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    for (const { start, end, label, destination } of blockLinks(node)) {
      placed.push({ label, destination, from: pos + 1 + start, to: pos + 1 + end });
    }
    return false;
  });
  return placed;
}

interface LinkState {
  readonly focused: boolean;
  /** Where a link shows its Markdown. */
  readonly open: ReadonlyArray<number>;
  readonly decorations: DecorationSet;
}

const linksKey = new PluginKey<LinkState>("composer-links");

function linkState(
  { doc, selection }: EditorState,
  {
    focused,
    held,
    wasOpen,
  }: { focused: boolean; held: boolean; wasOpen: (from: number) => boolean },
  elements: ComposerLinkElements,
): LinkState {
  const open: number[] = [];
  const decorations: Decoration[] = [];
  for (const { from, to, label, destination } of placedLinks(doc)) {
    const touched = selection.from <= to && selection.to >= from;
    // Showing the Markdown moves the text, so not under a held mouse and not for a marked range.
    if (focused && touched && (wasOpen(from) || (selection.empty && !held))) {
      open.push(from);
      continue;
    }
    const selected = !selection.empty && selection.from <= from && selection.to >= to;
    decorations.push(
      Decoration.widget(
        from,
        (view) => {
          const element = view.dom.ownerDocument.createElement("span");
          element.className = selected
            ? "composer-link composer-chip-range-selected"
            : "composer-link";
          element.contentEditable = "false";
          elements.add(element, { label, destination });
          return element;
        },
        {
          key: JSON.stringify([selected, label, destination]),
          side: 1,
          ignoreSelection: true,
          stopEvent: () => true,
          destroy: (element) => elements.remove(element as HTMLElement),
        },
      ),
      Decoration.inline(from, to, { class: "composer-link-source" }),
    );
  }
  return { focused, open, decorations: DecorationSet.create(doc, decorations) };
}

/** Where the caret goes to edit the Markdown of a drawn link. */
export function composerLinkPosition(view: EditorView, element: HTMLElement): number | null {
  if (!view.dom.contains(element)) return null;
  const at = view.posAtDOM(element, 0);
  const link = placedLinks(view.state.doc).find(({ from }) => from === at);
  return link ? link.from + 1 : null;
}

const elementsByEditor = new WeakMap<Editor, ComposerLinkElements>();

export function composerLinkElements(editor: Editor): ComposerLinkElements {
  let elements = elementsByEditor.get(editor);
  if (!elements) elementsByEditor.set(editor, (elements = new ComposerLinkElements()));
  return elements;
}

export const ComposerLinkExtension = Extension.create({
  name: "composerLinks",
  addProseMirrorPlugins() {
    const elements = composerLinkElements(this.editor);
    let held = false;
    const setFocus = (view: EditorView, focused: boolean) => {
      view.dispatch(view.state.tr.setMeta(linksKey, focused).setMeta("addToHistory", false));
      return false;
    };
    return [
      new Plugin<LinkState>({
        key: linksKey,
        state: {
          init: (_, state) =>
            linkState(state, { focused: false, held: false, wasOpen: () => false }, elements),
          apply(tr, old, _, state) {
            const focused = (tr.getMeta(linksKey) as boolean | undefined) ?? old.focused;
            if (!tr.docChanged && !tr.selectionSet && tr.getMeta(linksKey) === undefined) {
              return old;
            }
            const open = new Set(old.open.map((from) => tr.mapping.map(from)));
            return linkState(state, { focused, held, wasOpen: (from) => open.has(from) }, elements);
          },
        },
        props: {
          decorations: (state) => linksKey.getState(state)?.decorations,
          handleDOMEvents: {
            focus: (view) => setFocus(view, true),
            blur: (view) => setFocus(view, false),
            mousedown: (_, event) => {
              held = event.button === 0;
              return false;
            },
          },
        },
        view(view) {
          const target = view.dom.ownerDocument.defaultView ?? view.dom.ownerDocument;
          const release = () => {
            if (!held) return;
            held = false;
            setFocus(view, view.hasFocus());
          };
          const events = ["mouseup", "dragstart", "contextmenu"];
          for (const type of events) target.addEventListener(type, release);
          return {
            destroy() {
              for (const type of events) target.removeEventListener(type, release);
            },
          };
        },
      }),
    ];
  },
});
