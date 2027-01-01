import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { formatInlineContextReference } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import {
  threadContextRecord,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { formatThreadLink } from "@t3tools/shared/threadLinks";

import {
  answerContextRecords,
  buildQuestionAnswers,
  namePicturesInAnswer,
  noteQuestionOption,
  pickQuestionOption,
  typeQuestionAnswer,
  appendAnswerToPrompt,
  derivePendingUserInputProgress,
  projectPendingUserInputAnswer,
} from "./pendingUserInput";

describe("projectPendingUserInputAnswer", () => {
  const record = threadContextRecord(
    {
      environmentId: EnvironmentId.make("env-answer"),
      threadId: ThreadId.make("reference-thread"),
    },
    "Reference work",
  );

  it("names the pictures and sessions of an answer in the comment on its citation", () => {
    const comment = {
      id: "cited",
      sectionId: "file:notes.md",
      sectionTitle: "File comment",
      filePath: "notes.md",
      startIndex: 2,
      endIndex: 2,
      rangeLabel: "L3",
      text: `Like ${formatInlineContextReference({ kind: "image", contextId: toKindScopedComposerContextId("image", "one"), label: "this list" })} in ${formatInlineContextReference(record)}`,
      diff: "words",
    };
    const records = answerContextRecords(
      { threadContexts: [record], images: [{ id: "one", name: "shot.png" }] },
      { reviewComments: [comment], previewAnnotations: [], terminalContexts: [] },
    );
    const cited = records.find(({ kind }) => kind === "review-comment")!;
    expect(
      projectPendingUserInputAnswer(
        formatInlineContextReference(cited),
        records,
        record.environmentId,
      ),
    ).toContain(
      `Like this list (attached image: "shot.png") in ${formatThreadLink(record, record.label)}`,
    );
  });

  // regression: #28022, #36293, #63149 review comment, preview annotation and terminal chips in an answer reached the agent as bare links
  it("sends thread draft chips with their full content", () => {
    const reviewComment = {
      id: "file-comment-1",
      sectionId: "branch",
      sectionTitle: "Changes",
      filePath: "notes.md",
      startIndex: 2,
      endIndex: 2,
      rangeLabel: "+2",
      text: "Rename this to line two updated",
      diff: "@@ -0,0 +2,1 @@\n+line two changed",
      fenceLanguage: "diff",
    };
    const annotation = {
      id: "annotation-1",
      pageUrl: "http://localhost:3000/",
      pageTitle: "Home",
      comment: "FIRST NOTE: this features section looks too bare; add three feature cards",
      elements: [],
      regions: [],
      strokes: [],
      styleChanges: [],
      screenshot: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const terminalContext = {
      id: "terminal-1",
      threadId: ThreadId.make("reference-thread"),
      createdAt: "2026-01-01T00:00:00.000Z",
      terminalId: "term-1",
      terminalLabel: "Terminal 1",
      lineStart: 5,
      lineEnd: 6,
      text: "npm test failed\nAssertionError: expected false to be true",
    };
    const records = answerContextRecords(undefined, {
      reviewComments: [reviewComment],
      previewAnnotations: [annotation],
      terminalContexts: [terminalContext],
    });
    const answer = `See my notes: ${records
      .map((record) =>
        formatInlineContextReference({
          kind: record.kind,
          contextId: record.contextId,
          label: record.label,
        }),
      )
      .join(" ")}`;
    const projected = projectPendingUserInputAnswer(answer, records, EnvironmentId.make("env-1"));
    expect(projected).toContain("Rename this to line two updated");
    expect(projected).toContain("+line two changed");
    expect(projected).toContain(`comment: ${annotation.comment}`);
    expect(projected).toContain(
      "5 | npm test failed\n6 | AssertionError: expected false to be true",
    );
  });

  // regression: #18789 answers to pending questions lost exact text and option values
  it("preserves option values and exact answer text", () => {
    const options = [" first\t", "second"];
    expect(projectPendingUserInputAnswer(options, [record], EnvironmentId.make("env-1"))).toBe(
      options,
    );
    expect(
      projectPendingUserInputAnswer("  Edited answer\n", [record], EnvironmentId.make("env-1")),
    ).toBe("  Edited answer\n");
  });
});

const singleSelectQuestion = {
  id: "scope",
  header: "Scope",
  question: "What should the plan target first?",
  options: [
    {
      label: "Orchestration-first",
      description: "Focus on orchestration first",
    },
  ],
  multiSelect: false,
} as const;

describe("pending user input question progress", () => {
  const questions = [
    singleSelectQuestion,
    {
      id: "compat",
      header: "Compat",
      question: "How strict should compatibility be?",
      options: [
        {
          label: "Keep current envelope",
          description: "Preserve current wire format",
        },
      ],
      multiSelect: false,
    },
  ] as const;

  it("derives the active question and advancement state", () => {
    expect(
      derivePendingUserInputProgress(
        questions,
        {
          scope: {
            selectedOptionValues: ["Orchestration-first"],
          },
        },
        0,
      ),
    ).toMatchObject({
      questionIndex: 0,
      activeQuestion: questions[0],
      selectedOptionValues: ["Orchestration-first"],
      customAnswer: "",
      resolvedAnswer: "Orchestration-first",
      answeredQuestionCount: 1,
      isLastQuestion: false,
      isComplete: false,
      canAdvance: true,
    });
  });

  it("advances past an unselected optional single choice", () => {
    const optionalChoice = {
      id: "extras",
      header: "Extras",
      question: "Include extras?",
      options: [
        { label: "true", description: "Yes", value: "true" },
        { label: "false", description: "No", value: "false" },
      ],
      allowCustomAnswer: false,
      required: false,
    } as const;
    const mixed = [optionalChoice, singleSelectQuestion] as const;

    expect(derivePendingUserInputProgress(mixed, {}, 0)).toMatchObject({
      canAdvance: true,
      isComplete: false,
    });
    expect(
      derivePendingUserInputProgress(mixed, { extras: { attachmentsBlocked: true } }, 0),
    ).toMatchObject({ canAdvance: false });
    expect(derivePendingUserInputProgress(mixed, {}, 1)).toMatchObject({ canAdvance: false });
    expect(
      derivePendingUserInputProgress(
        mixed,
        { scope: { selectedOptionValues: ["Orchestration-first"] } },
        1,
      ),
    ).toMatchObject({ canAdvance: true, isComplete: true });
  });
});

describe("appendAnswerToPrompt", () => {
  // regression: #12577 clicking a question option discarded typed text
  it("moves the typed answer into an empty thread draft", () => {
    expect(appendAnswerToPrompt("", "also rename the flag ")).toBe("also rename the flag");
  });

  it("appends the typed answer after an existing thread draft", () => {
    expect(appendAnswerToPrompt("first half\n", "second half")).toBe("first half\n\nsecond half");
  });
});

it("names the picture an answer's words stand for", () => {
  const images = [
    { id: "one", name: "image.png" },
    { id: "two", name: "screen.png" },
  ];
  const label = (id: string, words: string) =>
    formatInlineContextReference({
      kind: "image",
      contextId: toKindScopedComposerContextId("image", id),
      label: words,
    });
  expect(namePicturesInAnswer(`Like ${label("two", "this list")}`, images)).toBe(
    'Like this list (attached image 2: "screen.png")',
  );
  expect(namePicturesInAnswer(["1", label("one", "here")], images.slice(0, 1))).toEqual([
    "1",
    'here (attached image: "image.png")',
  ]);
  expect(namePicturesInAnswer(label("gone", "this list"), images)).toBe("this list");
});

describe("an option and own words in one answer", () => {
  const single = {
    id: "single",
    options: [
      { label: "Add tests", value: "1" },
      { label: "Refactor", value: "2" },
    ],
  };
  const several = { ...single, id: "several", multiSelect: true, minSelections: 2 };
  const answerOf = (question: typeof single, draft: PendingUserInputDraftAnswer) =>
    buildQuestionAnswers([question], { [question.id]: draft })?.[question.id];

  it("sends notes before the words, and keeps them through picks and typing", () => {
    let draft = noteQuestionOption(several, undefined, "1", "only slow ones");
    expect(answerOf({ ...several, minSelections: 1 } as typeof single, draft)).toBe(
      'Note on "Add tests" (not chosen): only slow ones',
    );
    draft = pickQuestionOption(several, draft, "1");
    draft = pickQuestionOption(several, draft, "2");
    draft = typeQuestionAnswer(several, draft, "soon");
    expect(answerOf(several, draft)).toEqual([
      "1",
      "2",
      'Note on "Add tests": only slow ones\n\nsoon',
    ]);
    expect(noteQuestionOption(several, draft, "1", " ").optionNotes).toBeUndefined();
    const exact = { ...single, allowCustomAnswer: false };
    expect(noteQuestionOption(exact, {}, "1", "no")).toEqual({});
  });

  it("sends the option first and then the words", () => {
    const picked = pickQuestionOption(single, { customAnswer: " only for 1) \n" }, "2");
    expect(answerOf(single, picked)).toBe("2\n\nonly for 1)");
    expect(answerOf(single, typeQuestionAnswer(single, picked, "all 3"))).toBe("2\n\nall 3");
    expect(answerOf(several, { selectedOptionValues: ["1", "2"], customAnswer: "soon" })).toEqual([
      "1",
      "2",
      "soon",
    ]);
  });

  it("takes a picked option back, so that the words go alone", () => {
    const picked = pickQuestionOption(single, { customAnswer: "neither" }, "2");
    expect(answerOf(single, pickQuestionOption(single, picked, "2"))).toBe("neither");
    expect(answerOf(single, pickQuestionOption(single, { selectedOptionValues: ["2"] }, "2"))).toBe(
      undefined,
    );
  });

  it("words do not stand in for options that are still missing", () => {
    expect(answerOf(several, { selectedOptionValues: ["1"], customAnswer: "soon" })).toBe(
      undefined,
    );
  });

  it("never sends words with an option only its exact value is taken for", () => {
    const exact = { ...single, allowCustomAnswer: false };
    expect(answerOf(exact, { selectedOptionValues: ["1"], customAnswer: "soon" })).toBe("1");
  });
});
