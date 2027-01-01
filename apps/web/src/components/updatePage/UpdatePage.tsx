import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateId, SessionUpdateVersion } from "@t3tools/contracts/sessionUpdates";
import { formatUpdateLink } from "@t3tools/shared/updateLinks";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, PanelRightCloseIcon } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { useClientSettings, useLayoutMode } from "~/hooks/useSettings";
import { useNowMinute } from "~/hooks/useNowMinute";
import {
  type AssistantTextSelector,
  resolveAssistantCitationRange,
} from "~/lib/assistantTextSelection";
import { copyCitedText, copyReviewComment } from "~/lib/copyCitation";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn, randomUUID } from "~/lib/utils";
import { useComposerDraftStore } from "~/composerDraftStore";
import { buildUpdateReviewComment } from "~/reviewCommentContext";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  dateTimeFormatOf,
  formatDateTimeTimestamp,
  formatDayAwareTimestamp,
} from "~/timestampFormat";
import { useVscodeLayout } from "~/vscodeLayout";
import ChatMarkdown from "../ChatMarkdown";
import { AssistantSelectionToolbar } from "../chat/AssistantSelectionToolbar";
import { pageColumnsKey } from "../chat/chatColumnsStore";
import { useFiguresAndUpdatesEnabled } from "../chat/figuresAndUpdatesEnabled";
import { highlightCitedWords } from "../chat/citationHighlight";
import { CardCiteContext, CopyFigureCitationContext } from "../chat/figureContexts";
import { MessageCopyButton } from "../chat/MessageCopyButton";
import { usePseudocodeEnabled } from "../chat/pseudocodeEnabled";
import { usePageColumns } from "../pageColumns/usePageColumns";
import {
  DetachedComposerDraftContext,
  useAppendToComposer,
  useCanAppendToComposer,
} from "../toolTab/detachedComposer";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { toastManager } from "../ui/toast";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { numbersBefore, updatePageMarkdown, updatePageQuote } from "./openedPage.logic";
import { useAskedSection } from "./sectionJump";
import { UpdateMark } from "./UpdateMark";
import { UpdateVersionMenu } from "./UpdateVersionMenu";
import { useOpenedUpdatePage } from "./useOpenedUpdatePage";
import { useUpdatePageActions } from "./useUpdatePageActions";

/** Under the page's name and a section's heading. */
const TEXT_HEADING_LEVEL = 2;
/** Above a section after a jump to it. */
const JUMP_MARGIN_PX = 16;
/** Above cited words, so a heading over them stays in sight. */
const WORDS_MARGIN_PX = 96;

const pageFlows = (content: HTMLElement) =>
  content.querySelectorAll(":scope > [data-columns-flow]");

/** Says in one sentence why there is no page to read. */
function PageNotice({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <p role="status" dir="auto" className="max-w-120 text-sm text-balance wrap-anywhere">
        {children}
      </p>
      {action}
    </div>
  );
}

/** A page an agent keeps about one topic of a session, as a tab. */
export default function UpdatePage({
  threadRef,
  pageId,
  name,
  cwd,
  visible,
  besideChat = null,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pageId: SessionUpdateId;
  /** The name the tab has, for while the page is not read. */
  readonly name: string;
  /** The session's folder, where files its text names are. */
  readonly cwd: string | undefined;
  readonly visible: boolean;
  /** Set in its chat's column, which has its name and buttons and can cover the chat. */
  readonly besideChat?: "beside" | "covers" | null;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const { environmentId } = threadRef;
  const environment = useEnvironment(environmentId);
  const machine = environment?.label ?? gt`this machine`;
  const isEnabled = useFiguresAndUpdatesEnabled(environmentId);
  const usesPseudocode = usePseudocodeEnabled(environmentId);
  const sessionTitle = useQuietThreadShell(threadRef)?.title.trim() || gt`Session`;
  const { row, page, connected, isListed, failure, retry, readScrollTop, saveScrollTop } =
    useOpenedUpdatePage(threadRef, pageId, visible);
  const { canChange, setSettled } = useUpdatePageActions(threadRef);
  const appendToComposer = useAppendToComposer();
  const canQuote = useCanAppendToComposer();
  const detachedDraft = use(DetachedComposerDraftContext);
  const isChatHidden = detachedDraft !== null;
  const draftTarget = detachedDraft ?? threadRef;
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const timestampFormat = useClientSettings(dateTimeFormatOf);
  const now = Date.parse(`${useNowMinute(false)}:00Z`);
  const [viewport, setViewport] = useState<HTMLElement | null>(null);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const threadKey = scopedThreadKey(threadRef);
  const layout = useVscodeLayout(useLayoutMode() === "vscode");
  const columns = usePageColumns({
    pageKey: pageColumnsKey("update", `${threadKey}:${pageId}`),
    follows: threadKey,
    scroller: viewport,
    content,
    flows: pageFlows,
    keepsPlace: true,
    laneClassName: "chat-text w-(--chat-width-setting) text-sm",
    isSingle: besideChat !== null,
  });
  const laneWidth = columns.lane?.width ?? columns.lineWidth;
  const sectionsRef = useRef<HTMLDivElement>(null);
  /** The earlier versions that stand in place of their sections. */
  const [earlier, setEarlier] = useState<Readonly<Record<string, SessionUpdateVersion | null>>>({});

  const time = (at: string) => formatDayAwareTimestamp(at, timestampFormat, now);
  const pageName = row?.name ?? page?.name ?? name;
  const isSettled = row?.isSettled ?? page?.isSettled ?? false;
  const asOf = page
    ? gt`As of ${{ time: formatDateTimeTimestamp(page.updatedAt, timestampFormat) }}`
    : "";
  const sectionElements = () => [
    ...(sectionsRef.current?.querySelectorAll<HTMLElement>("[data-update-section]") ?? []),
  ];
  const jumpTo = (id: string) => {
    const section = sectionElements().find((element) => element.dataset.updateSection === id);
    if (section) columns.controller.scrollToElement(section, JUMP_MARGIN_PX);
  };
  const showWords = (id: string | null, words: AssistantTextSelector) => {
    const article = content?.querySelector<HTMLElement>("article");
    const sections = sectionElements();
    const section = sections.find((element) => element.dataset.updateSection === id);
    if (!article) return;
    const onPage = resolveAssistantCitationRange(article, words);
    const startsIn = onPage && sections.find((element) => element.contains(onPage.startContainer));
    const isInPlace = id === null ? !startsIn : section !== undefined && startsIn === section;
    // The same words elsewhere on the page are not the cited ones.
    const range = isInPlace ? onPage : section && resolveAssistantCitationRange(section, words);
    const place = range?.startContainer.parentElement ?? section ?? article;
    columns.controller.scrollToElement(place, range ? WORDS_MARGIN_PX : JUMP_MARGIN_PX);
    if (range) highlightCitedWords(article, range);
    else
      toastManager.add({
        type: "warning",
        title: gt`The quoted text has changed`,
        description: gt`Showing where it stood. The saved quote is unchanged.`,
      });
  };
  const { asked, done } = useAskedSection(threadRef, pageId);
  const isRead = page !== null && viewport !== null && (row?.revision ?? 0) <= page.revision;
  const showAsked = useEffectEvent(() => {
    if (asked?.words) showWords(asked.sectionId, asked.words);
    else if (asked?.sectionId) jumpTo(asked.sectionId);
    done();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the page, whose text has to be laid out first
  useEffect(() => {
    if (!visible || !isRead || asked === null) return;
    const frame = view.requestAnimationFrame(() => showAsked());
    return () => view.cancelAnimationFrame(frame);
  }, [visible, isRead, asked, view]);
  const showEarlier = (id: string, version: SessionUpdateVersion | null) => {
    setEarlier((shown) => ({ ...shown, [id]: version }));
    // Above the section the reader stands in: the new text goes under the same heading.
    if (version) view.requestAnimationFrame(() => jumpTo(id));
  };

  const readNotice = () => {
    if (environment === null)
      return <PageNotice>{gt`The machine of this page is not known here any more.`}</PageNotice>;
    if (!connected)
      return page ? null : (
        <PageNotice>{gt`${{ machine }} is not connected. The page shows when it is back.`}</PageNotice>
      );
    if (environment.serverConfig?.environment.capabilities.sessionUpdates !== true)
      return (
        <PageNotice>{gt`${{ machine }} runs a version without update pages. Update it to read this one.`}</PageNotice>
      );
    if (!isEnabled)
      return (
        <PageNotice>{gt`Figures and updates are switched off in the settings of ${{ machine }}.`}</PageNotice>
      );
    if (failure?.isMissing || (isListed && row === null))
      return <PageNotice>{gt`This page does not exist any more.`}</PageNotice>;
    if (page) return null;
    if (failure)
      return (
        <PageNotice
          action={
            <Button variant="outline" onClick={retry}>
              <T>Try again</T>
            </Button>
          }
        >{gt`The page could not be opened: ${{ reason: failure.message }}`}</PageNotice>
      );
    return <PageNotice>{gt`Opening the page…`}</PageNotice>;
  };
  const notice = readNotice();
  const tellOfHiddenDraft = () => {
    if (isChatHidden || besideChat === "covers")
      toastManager.add({ type: "success", title: gt`Added to this chat's draft` });
  };
  const figureQuote = ({ text, comment }: AssistantCitation) =>
    updatePageQuote(formatUpdateLink({ ...threadRef, pageId }, pageName), text, comment);
  const quoteFigure = (citation: AssistantCitation) => {
    const added = appendToComposer(figureQuote(citation), { focus: true }) ?? false;
    if (added) tellOfHiddenDraft();
    else toastManager.add({ type: "error", title: gt`Unable to add to chat` });
    return added;
  };
  const citedWords = (selector: AssistantCitation, range: Range, updatedAt: string) => {
    const shown = new Set(
      sectionElements()
        .filter((element) => range.intersectsNode(element))
        .map((element) => element.dataset.updateSection),
    );
    return buildUpdateReviewComment({
      id: randomUUID(),
      link: { ...threadRef, pageId },
      pageName,
      selector,
      sections: (page?.sections ?? [])
        .filter(({ id }) => shown.has(id))
        .map((section) => {
          const { heading, writtenAt } = earlier[section.id] ?? {
            heading: section.heading,
            writtenAt: section.updatedAt,
          };
          return { id: section.id, heading, writtenAt };
        }),
      pageUpdatedAt: updatedAt,
    });
  };
  const before = numbersBefore(
    page?.sections.map((section) => (earlier[section.id] ?? section).text) ?? [],
    usesPseudocode,
  );
  // On a first opening every section is new, which the page's own tag says once.
  const marksSections = page?.mark !== "new";

  return (
    <div className="@container/update relative flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {besideChat ? null : (
        <header className="flex h-10 shrink-0 items-center gap-1.5 ps-3 pe-3">
          <WorkspaceBreadcrumb
            ariaLabel={gt`Place of the page`}
            density="compact"
            className="flex-1"
          >
            <WorkspaceBreadcrumbItem className="min-w-0 shrink">
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams(threadRef)}
                className="min-w-0 rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <WorkspaceBreadcrumbText dir={textDirection(sessionTitle)}>
                  {sessionTitle}
                </WorkspaceBreadcrumbText>
              </Link>
            </WorkspaceBreadcrumbItem>
            <WorkspaceBreadcrumbSeparator>
              <ChevronRightIcon className="size-3.5" />
            </WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbItem current className="shrink-0">
              <WorkspaceBreadcrumbText dir={textDirection(pageName)}>
                {pageName || gt({ context: "name of an update page not read yet" })`Update`}
              </WorkspaceBreadcrumbText>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {layout ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={gt`Back to its chat`}
              onClick={() =>
                layout.openUpdatePageInChat(
                  threadRef,
                  { id: pageId, name: pageName },
                  { windowId: paneWindowIdOf(view) },
                )
              }
            >
              <PanelRightCloseIcon />
              <span className="@max-md/update:hidden">
                <T>Back to its chat</T>
              </span>
            </Button>
          ) : null}
          {page && notice === null ? columns.control : null}
          {page && notice === null ? (
            <MessageCopyButton
              text={updatePageMarkdown(
                {
                  title: page.title,
                  sections: page.sections.map((section) => {
                    const version = earlier[section.id];
                    return version
                      ? {
                          heading: version.heading,
                          text: `*${gt`Earlier version, from ${{ time: time(version.writtenAt) }}`}*\n\n${version.text}`,
                        }
                      : section;
                  }),
                },
                asOf,
              )}
              label={gt`Copy page as Markdown`}
              size="icon-xs"
              variant="ghost"
            />
          ) : null}
          {row && canChange ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void setSettled(row, !row.isSettled)}
            >
              {isSettled
                ? gt({ context: "verb, take the page out of the settled ones" })`Open again`
                : gt({ context: "verb, put the page away as done" })`Settle`}
            </Button>
          ) : null}
        </header>
      )}
      {notice ??
        (page ? (
          <ScrollArea
            radius="none"
            className="min-h-0 flex-1"
            focusRing={false}
            ref={(root) => {
              const element =
                root?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null;
              setViewport(element);
              if (!element) return;
              // Only a page that comes back returns to its place: later the reader scrolls it.
              if (element !== viewport) element.scrollTop = readScrollTop();
              const save = () => saveScrollTop(element.scrollTop);
              element.addEventListener("scroll", save, { passive: true });
              return () => element.removeEventListener("scroll", save);
            }}
          >
            {columns.probe}
            {columns.notes}
            <AssistantSelectionToolbar
              viewport={viewport}
              isWorking={false}
              threadRef={threadRef}
              floating={false}
              onCopyCitation={(citation, options, range) =>
                void copyReviewComment(
                  citedWords(citation, range, page.updatedAt),
                  threadRef,
                  options,
                )
              }
              {...(canQuote
                ? {
                    onCite: (citation, { range }) => {
                      addReviewComment(draftTarget, citedWords(citation, range, page.updatedAt), {
                        focus: true,
                      });
                      tellOfHiddenDraft();
                      return true;
                    },
                  }
                : {})}
            />
            <div
              ref={setContent}
              className="relative px-4 pt-6 pb-16 select-text @2xl/update:px-8"
              data-assistant-citation-viewport="true"
            >
              <article
                data-columns-flow
                style={
                  {
                    ...(laneWidth === null ? {} : { "--chat-content-max-width": `${laneWidth}px` }),
                    ...(columns.lane ? { marginInlineStart: columns.lane.start } : {}),
                  } as CSSProperties
                }
                className="chat-content-lane chat-text flex flex-col text-sm outline-none"
                tabIndex={-1}
                data-assistant-citation-source={`update:${pageId}`}
                data-assistant-citation-environment={threadRef.environmentId}
                data-assistant-citation-thread={threadRef.threadId}
              >
                {connected ? null : (
                  <p role="status" dir="auto" className="mb-4 border px-3 py-1.5">
                    {gt`${{ machine }} is not connected, so this page may have changed.`}
                  </p>
                )}
                {connected && failure ? (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border px-3 py-1.5">
                    <span role="status" dir="auto">
                      {gt`This page changed, but the change could not be read: ${{ reason: failure.message }}`}
                    </span>
                    <Button size="xs" variant="outline" onClick={retry}>
                      <T>Try again</T>
                    </Button>
                  </div>
                ) : null}
                <h1
                  dir={textDirection(page.title)}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 text-lg font-semibold wrap-anywhere"
                >
                  {page.title}
                  {page.mark === "new" ? <UpdateMark mark="new" /> : null}
                </h1>
                <p className="mt-2 text-muted-foreground">{asOf}</p>
                <ol className="mt-3 border-y py-1.5">
                  {page.sections.map((section, index) => {
                    const hasVersions = section.earlierVersions > 0 && connected;
                    return (
                      <li key={section.id} className="flex min-h-6 items-center gap-2 py-0.5">
                        <button
                          type="button"
                          onClick={() => jumpTo(section.id)}
                          className="min-w-0 cursor-pointer rounded-sm text-start outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          {index + 1}. <bdi>{section.heading}</bdi>
                        </button>
                        {marksSections && section.mark ? <UpdateMark mark={section.mark} /> : null}
                        <span
                          className={cn(
                            "ms-auto shrink-0 text-xs text-muted-foreground tabular-nums",
                            hasVersions && "-me-2",
                          )}
                        >
                          {hasVersions ? (
                            <UpdateVersionMenu
                              threadRef={threadRef}
                              pageId={pageId}
                              section={section}
                              shown={earlier[section.id] ?? null}
                              time={time}
                              onShow={(version) => showEarlier(section.id, version)}
                            />
                          ) : (
                            time(section.updatedAt)
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ol>
                <div ref={sectionsRef} data-columns-flow className="flex flex-col gap-6 pt-6">
                  {page.sections.map((section, index) => {
                    const version = earlier[section.id];
                    const mark = marksSections && !version ? section.mark : null;
                    const { heading, text } = version ?? section;
                    return (
                      <section
                        key={section.id}
                        data-update-section={section.id}
                        data-columns-flow
                        aria-label={heading}
                        className="relative flex flex-col gap-2"
                      >
                        {mark ? (
                          <span
                            data-columns-rule
                            className="pointer-events-none absolute inset-y-0 -start-3 border-s-3 border-foreground"
                          />
                        ) : null}
                        <div data-columns-heading className="flex items-center gap-3">
                          <h2
                            dir={textDirection(heading)}
                            className="min-w-0 flex-1 text-base font-semibold wrap-anywhere"
                          >
                            {index + 1}. {heading}
                          </h2>
                          {mark ? <UpdateMark mark={mark} /> : null}
                        </div>
                        {version ? (
                          <div
                            data-columns-heading
                            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border border-dashed px-3 py-1"
                          >
                            <span role="status">{gt`Earlier version, from ${{ time: time(version.writtenAt) }}`}</span>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => showEarlier(section.id, null)}
                            >
                              <T>Back to the current one</T>
                            </Button>
                          </div>
                        ) : null}
                        <div
                          className="contents"
                          style={
                            {
                              "--algorithms-before": before[index]!.algorithms,
                              "--figures-before": before[index]!.figures,
                            } as CSSProperties
                          }
                        >
                          <CardCiteContext value={canQuote ? quoteFigure : null}>
                            <CopyFigureCitationContext
                              value={(citation, options) =>
                                copyCitedText(figureQuote(citation), options)
                              }
                            >
                              <ChatMarkdown
                                text={text}
                                cwd={cwd}
                                threadRef={threadRef}
                                previewMarkdownFences
                                lineBreaks={shouldPreserveAssistantLineBreaks(text)}
                                headingLevelOffset={TEXT_HEADING_LEVEL}
                              />
                            </CopyFigureCitationContext>
                          </CardCiteContext>
                        </div>
                      </section>
                    );
                  })}
                </div>
              </article>
            </div>
          </ScrollArea>
        ) : null)}
    </div>
  );
}
