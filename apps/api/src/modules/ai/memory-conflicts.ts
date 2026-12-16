type Claim = { slot: string; value: string };

type MemoryLike = { id: string; content: string };

const preferenceCue = /(?:\bprefer\b|\blike\b|\bfavori[st]e\b|\bworks? best\b|\bfocus best\b|ترجیح|دوست دارم|می پسندم|بهتر تمرکز|تمرکز بهتری)/iu;

function claim(content: string): Claim | null {
  const text = content.toLocaleLowerCase().replace(/[ي]/g, "ی").replace(/[ك]/g, "ک").replace(/[\u200c\s]+/gu, " ");
  const correctedName = text.match(/\bmy name (?:isn't|is not)\s+[\p{L}][\p{L}'-]*[,; ]+(?:but\s+)?(?:it's|it is|actually|call me)\s+([\p{L}][\p{L}'-]*)/iu)
    ?? text.match(/(?:^|\s)(?:اسمم|اسم من|نامم|نام من)\s+[\p{L}][\p{L}'-]*\s+نیست[,،; ]+(?:(?:اسمم|اسم من|نامم|نام من)\s*)?([\p{L}][\p{L}'-]*)\s*(?:است|هست|ـه)(?:\s|$)/u);
  if (correctedName?.[1]) return { slot: "user_name", value: correctedName[1].trim() };

  const nameMatch = text.match(/(?:\bmy name is|\bcall me|\bi am called)\s+([\p{L}][\p{L}'-]*)/iu)
    ?? text.match(/(?:^|\s)(?:اسمم|اسم من|نامم|نام من)\s+([\p{L}][\p{L}'-]*)/u);
  if (nameMatch?.[1]) {
    const nameStart = nameMatch.index ?? 0;
    const afterName = text.slice(nameStart + nameMatch[0].length).trimStart();
    // A negated name is a denial, not a positive replacement claim. Do not
    // archive the existing name unless a positive correction was also parsed above.
    if (/^(?:isn't\b|is\s+not\b|ain't\b|نیست(?:\s|$)|نمی\s+باشد(?:\s|$))/iu.test(afterName)) return null;
    return { slot: "user_name", value: nameMatch[1].trim() };
  }
  if (!preferenceCue.test(text) || /(?:\b(?:don't|do not|doesn't|does not|never|not)\b|(?:ترجیح نمی|دوست ندارم|نمی پسندم|نمی‌پسندم|دلخواه من نیست))/iu.test(text)) return null;

  const hasAnswerContext = /(?:\banswers?\b|\brepl(?:y|ies)\b|\bexplanations?\b|پاسخ|جواب|توضیح)/iu.test(text);
  if (hasAnswerContext) {
    const concise = /(?:\bconcise\b|\bbrief\b|\bshort\b|مختصر|موجز|کوتاه)/iu.test(text);
    const detailed = /(?:\bdetailed\b|\bthorough\b|\blong\b|مفصل|با جزئیات|بلند)/iu.test(text);
    if (concise !== detailed) return { slot: "response_detail", value: concise ? "concise" : "detailed" };
  }

  const hasFocusContext = /(?:\bfocus\b|\bfocused\b|\bconcentrat\w*\b|\bwork\b|\bstudy\b|تمرکز|کار|درس|مطالعه)/iu.test(text);
  if (hasFocusContext) {
    const morning = /(?:\bmorning\b|\bearly\b|صبح|سحر)/iu.test(text);
    const evening = /(?:\bevening\b|\bnight\b|\blate\b|عصر|شب|شب ها)/iu.test(text);
    if (morning !== evening) return { slot: "focus_time", value: morning ? "morning" : "evening" };
  }

  const hasSettingContext = /(?:\bsetting\b|\benvironment\b|\bworkspace\b|\boffice\b|\bstudy\b|\bfocus\b|فضا|محیط|دفتر|مطالعه|تمرکز)/iu.test(text);
  if (hasSettingContext) {
    const quiet = /(?:\bquiet\b|\bcalm\b|\bpeaceful\b|\bsilent\b|آرام|خلوت|بی سر و صدا|بدون جلسه)/iu.test(text);
    const noisy = /(?:\bnoisy\b|\bloud\b|\bbusy\b|شلوغ|پر سر و صدا)/iu.test(text);
    if (quiet !== noisy) return { slot: "work_environment", value: quiet ? "quiet" : "noisy" };
  }

  const hasLanguageContext = /(?:\banswers?\b|\brepl(?:y|ies)\b|\brespond\w*\b|پاسخ|جواب|فارسی|انگلیسی)/iu.test(text);
  if (hasLanguageContext) {
    const persian = /(?:persian|farsi|فارسی)/iu.test(text);
    const english = /(?:english|انگلیسی)/iu.test(text);
    if (persian !== english) return { slot: "response_language", value: persian ? "persian" : "english" };
  }

  const hasWorkArrangementContext = /(?:\bwork\b|\bworking\b|\bsetup\b|\bworkplace\b|کار|شغل|محیط کاری)/iu.test(text);
  if (hasWorkArrangementContext) {
    const remote = /(?:\bremote\b|\bwork from home\b|\bwfh\b|\btelework\b|دورکار|دورکاری|از خانه کار)/iu.test(text);
    const office = /(?:\boffice\b|\bonsite\b|\bin person\b|حضوری|دفتر کار)/iu.test(text);
    if (remote !== office) return { slot: "work_arrangement", value: remote ? "remote" : "office" };
  }
  return null;
}

/** Find narrowly recognized opposing preference claims; ambiguous prose is left untouched. */
export function findContradictoryMemories(candidate: string, existing: readonly MemoryLike[]) {
  const next = claim(candidate);
  if (!next) return [];
  return existing.filter((memory) => {
    const prior = claim(memory.content);
    return prior?.slot === next.slot && prior.value !== next.value;
  });
}
