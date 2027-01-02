'use strict';

/**
 * DI Dive — Compile-Then-Execute Pre-Execution Meta-Prompt & Plan Compiler (`src/prompt-compiler.js`, v0.5.0).
 * Zero external dependencies — pure Node.js (>= 18).
 *
 * Before DI Dive executes ANY user instruction (text or voice), this compiler runs a deterministic
 * 6-pass pipeline so commands never misfire, guess ambiguous targets, or ignore negations:
 *   Pass 1: Normalize bilingual Bangla/English/Banglish utterance & resolve self-corrections ("X না, Y").
 *   Pass 2: Extract negated actions & formatting/draft constraints ("পাঠাবে না, শুধু ড্রাফট করো").
 *   Pass 3: Classify across all 10 modern automation domains & detect active project context.
 *   Pass 4: Evaluate Ambiguity & Irreversible Action Guard (`execute` | `confirm_required` | `clarify_required` | `blocked_safety`).
 *   Pass 5: Retrieve 3-Tier Cognitive Memory (Semantic + Procedural + Reflexion Failure Lessons + Episodic receipts).
 *   Pass 6: Compile typed Domain Execution IR (`irSteps[]` with mandatory `verifyAfter`) + high-precision `compiledPrompt`.
 */

const { selectOptimalTechRoute } = require('./task-planner');
const {
  normalizeAndGroundUtterance,
  deconstructExecutionPlan,
  buildCapabilityManifest,
  VERIFY_BEFORE_REFUSE_DIRECTIVE
} = require('./autonomous-orchestrator');
const {
  CognitiveMemoryEngine,
  formatMemoryContextBlock,
  extractConversationPreferenceRule
} = require('./memory-engine');
const {
  detectPromptInjectionSignals,
  redactSecrets
} = require('./security');
const {
  detectUtteranceLanguage,
  classifyProblemReport
} = require('./diagnosis-workflow');

const NEGATION_CONSTRAINT_RULES = Object.freeze([
  { id: 'do_not_submit', re: /\b(?:without\s+submitting|do\s+not\s+submit|don['’]t\s+submit|never\s+submit|submit\s+korb[eo]n?\s*na|submit\s+korona)\b|(?:সাবমিট\s+কর(?:ব(?:ে|েন)|িস|বি)\s+না)/iu, label: 'DO NOT submit the form; keep edits unsent/draft.' },
  { id: 'do_not_publish', re: /\b(?:do\s+not\s+publish|don['’]t\s+publish|never\s+publish|not\s+public|without\s+publishing|(?:publish|post|public)\s+(?:korb[eo]n?|korona|koris)\s*na)\b|(?:(?:এখন\s+)?(?:পাবলিশ|পাবলিক|পোস্ট)\s+কর(?:ব(?:ে|েন)|িস|বি)\s+না)/iu, label: 'DO NOT publish publicly; save as Draft only.' },
  { id: 'do_not_send', re: /\b(?:do\s+not\s+send|don['’]t\s+send|never\s+send|without\s+sending|(?:pathab[eo]n?|pathao|pathais|send\s+korb[eo]n?|send\s+korona|reply\s+dib[eo]n?|reply\s+dio)\s*na)\b|(?:(?:পাঠাও|পাঠাবে|পাঠাবেন|পাঠিও|পাঠাইস|পাঠাবি|সেন্ড\s+করবে|সেন্ড\s+করবেন|সেন্ড\s+করিস|রিপ্লাই\s+দিবে|রিপ্লাই\s+দিবেন)\s+না)/iu, label: 'DO NOT send the message/email; prepare draft or read only.' },
  { id: 'do_not_deploy_prod', re: /\b(?:do\s+not\s+deploy(?:\s+to\s+production)?|don['’]t\s+deploy(?:\s+to\s+production)?|without\s+deploying|staging\s+only|deploy\s+(?:korb[eo]n?|korona|koris)\s*na)\b|(?:(?:প্রোডাকশনে\s+)?(?:ডেপ্ল[য়য়]|ডিপ্ল[য়য়])\s+কর(?:ব(?:ে|েন)|িস|বি)\s+না)/iu, label: 'DO NOT deploy to production; restrict strictly to staging/local.' },
  { id: 'do_not_push', re: /\b(?:do\s+not\s+(?:git\s+)?push|don['’]t\s+(?:git\s+)?push|never\s+push|without\s+pushing|push\s+(?:korb[eo]n?|korona|koris)\s*na)\b|(?:পুশ\s+কর(?:ব(?:ে|েন)|িস|বি)\s+না)/iu, label: 'DO NOT git push to remote repositories.' },
  { id: 'do_not_delete', re: /\b(?:do\s+not\s+(?:delete|remove|erase)|don['’]t\s+(?:delete|remove|erase)|never\s+delete|without\s+deleting|(?:delete|muche\s+felb[eo]n?|muicha\s+dis)\s*(?:korb[eo]n?|korona|koris|koro)?\s*na)\b|(?:(?:ডিলিট|মুছে\s+ফেল|মুইছা\s+দিস|মুইছা\s+ফেলবি)\s*(?:কর(?:ব(?:ে|েন)|িস|বি))?\s*না|(?:ফাইল\s+)?ডিলিট\s+কর(?:ব(?:ে|েন)|িস|বি)\s+না)/iu, label: 'DO NOT delete or remove any files, folders, or records.' },
  { id: 'do_not_modify_security', re: /\b(?:without\s+(?:changing|modifying)\s+(?:security|permissions?|settings?)|do\s+not\s+change\s+security|don['’]t\s+change\s+security|security\s+change\s+korb[eo]n?\s*na)\b|(?:সিকিউরিটি\s+(?:সেটিংস\s+)?পরিবর্তন\s+কর(?:ব(?:ে|েন)|িস)\s+না)/iu, label: 'DO NOT modify security settings, credentials, or host permissions.' },
  { id: 'do_not_restart', re: /\b(?:without\s+restarting|do\s+not\s+restart|don['’]t\s+restart|restart\s+(?:korb[eo]n?|korona)\s*na)\b|(?:রিস্টার্ট\s+কর(?:ব(?:ে|েন)|িস)\s+না)/iu, label: 'DO NOT restart running production services; inspect read-only.' },
  { id: 'draft_only', re: /\b(?:save\s+(?:as\s+|it\s+in\s+)?drafts?(?:\s+only)?|draft\s+only|only\s+draft(?:\s+rakho)?|(?:shudhu|sudhu)\s+draft(?:\s+(?:koro|korun|rakho|rakhun|save))?)\b|(?:(?:শুধু|আগে)\s+ড্রাফট(?:\s+করে\s+দেখাও|\s+করে\s+রাখো|\s+সেভ|\s+রাখো|\s+রাখুন|\s+করো|\s+করুন)?|ড্রাফট\s+(?:করে\s+(?:দেখাও|দেখান|রাখো|রাখুন)|সেভ\s+(?:করো|করুন)|রাখো|রাখুন))/iu, label: 'DRAFT ONLY: save/show draft and wait for user review.' },
  { id: 'plain_text_no_markdown', re: /\b(?:plain\s+text|no\s+markdown|no\s+asterisks?|without\s+markdown|star\s+mark\s+dib[eo]n?\s*na)\b|(?:প্লেন\s+টেক্সট|স্টার\s+মার্ক\s+দিব(?:ে|েন)\s+না)/iu, label: 'PLAIN TEXT ONLY: emit zero markdown asterisks (* or **).' },
  { id: 'exclude_spam_promo', re: /(?:স্প্যাম\s+বা\s+প্রমোশন\s+না|not\s+spam(?:\s+or\s+promotions?)?|spam\s+(?:ba|or)\s+promotion\s+na)/iu, label: 'EXCLUDE Spam and Promotions tabs; inspect Important/Primary inbox only.' }
]);

function detectLang(text) {
  return detectUtteranceLanguage(text);
}

/**
 * Pass 1: Detects and resolves bilingual self-corrections — both single-turn ("আসলে WhatsApp না,
 * Telegram ওপেন করো", "Wait not Chrome, open Firefox instead", "Open Chrome, actually no, open Edge",
 * "WhatsApp বাদ দিয়ে Telegram খোলো") AND cross-turn follow-ups against `context.recentConversation`
 * ("No, I meant Firefox", "না, ওটা না, ফায়ারফক্স খোলো", "Actually use Telegram instead").
 */
function resolveSelfCorrection(text, context = {}) {
  const clean = String(text || '').trim();
  if (!clean) {
    return { detected: false, rejected: '', chosen: '', excludedTargets: [], resolvedText: clean, crossTurn: false };
  }

  const inferPriorTarget = () => {
    const recent = Array.isArray(context?.recentConversation) ? context.recentConversation : [];
    if (!recent.length) return '';
    const prevUser = String(recent[recent.length - 1]?.user || '').trim();
    if (!prevUser) return '';
    const m = prevUser.match(/\b(?:open|launch|start|use|run|check|switch\s+to|go\s+to)\s+([A-Za-z0-9._-]{2,40})/i)
      || prevUser.match(/([A-Za-z0-9._\u0980-\u09FF-]{2,40})\s+(?:ওপেন|খোলো|খুলুন|চালু|চেক)/u);
    return (m?.[1] || prevUser.slice(0, 48)).trim();
  };

  // Pattern A (Bengali/Banglish): "(আসলে) <rejected> না/নয় (বরং), <chosen> ..."
  const bnMatch = clean.match(/^(?:আসলে\s+|নাহ\s+|না\s+)?([^,।;\n]{2,50}?)\s+(?:না(?:\s+বরং)?|নয়|নয়)(?:\s*[,।;]\s*|\s+বরং\s+)(.+)$/u);
  if (bnMatch) {
    const rawRejected = bnMatch[1].trim();
    const tail = bnMatch[2].trim();
    // Ignore pure action-negations like "পোস্ট পাবলিশ করবে না, শুধু ড্রাফট করো" (those are negated actions, not target self-corrections)
    const isActionNegation = /(?:করবে|করবেন|করো|পাঠাও|পাঠাবে|পাঠাবেন|দিবেন|রাখবে|খুলবে|পাবলিশ|সেন্ড)\s*$/u.test(rawRejected);
    if (!isActionNegation && tail.length >= 2) {
      const rejected = rawRejected.replace(/(?:-?এ|-?তে)$/u, '').trim() || rawRejected;
      const isDeicticPrior = /^(?:ওটা|ওইটা|এটা|সেটা|আগেরটা)$/u.test(rejected);
      const effectiveRejected = isDeicticPrior ? (inferPriorTarget() || rejected) : rejected;
      const chosenToken = tail
        .replace(/^(?:শুধু|বরং|তাহলে|এটা)\s+/u, '')
        .split(/\s+(?:(?:ওপেন|খোলো|খুলুন|চালু|চেক|দেখাও|ড্রাফট|করো|করুন)(?=\s|$)|(?:open|launch|use|check)\b)/iu)[0]
        .replace(/(?:-?এ|-?তে)$/u, '')
        .trim();
      return {
        detected: true,
        rejected: effectiveRejected,
        chosen: chosenToken || tail,
        excludedTargets: [effectiveRejected],
        resolvedText: tail,
        crossTurn: isDeicticPrior
      };
    }
  }

  // Pattern A2 (Bengali): "<rejected> বাদ দিয়ে <chosen> ..."
  const bnSkipMatch = clean.match(/^([^,।;\n]{2,50}?)\s+বাদ\s+দ(?:িয়ে|িয়ে)\s+(.+)$/u);
  if (bnSkipMatch) {
    const rejected = bnSkipMatch[1].trim();
    const tail = bnSkipMatch[2].trim();
    if (rejected && tail.length >= 2) {
      const chosenToken = tail
        .split(/\s+(?:(?:ওপেন|খোলো|খুলুন|চালু|চেক|দেখাও|করো|করুন)(?=\s|$)|(?:open|launch|use|check)\b)/iu)[0]
        .trim();
      return {
        detected: true,
        rejected,
        chosen: chosenToken || tail,
        excludedTargets: [rejected],
        resolvedText: tail,
        crossTurn: false
      };
    }
  }

  // Pattern A3 (Mid-sentence Bengali/English/Banglish):
  // e.g. "Chrome খোলো, না Chrome না, Edge খোলো" / "Open Notepad — actually not Notepad, open Calculator" / "Open Chrome, wait no, open Edge" / "Open Chrome, sorry, Firefox instead"
  const midSentencePivot = clean.match(/^(.{3,65}?)\s*(?:,|—|--|\.\.\.)\s*(?:(?:actually|wait|sorry|oops)\s+(?:not\s+([^,.;\n]{2,40}?)\s*[,;।:]|no\b\s*[,;।:]?)|(?:actually|wait)\s*,?\s*not\s+that\b\s*[,;।:]?|sorry\s*[,;।:]\s*|i\s+meant?\b\s*[,;।:]?|না\s+(?:([^,।;\n]{2,40}?)\s+)?না(?=\s|[,;।:]|$)\s*[,;।:]?|na\s+(?:([^,.;\n]{2,40}?)\s+)?na\b\s*[,;।:]?|নাহ(?=\s|[,;।:]|$)\s*[,;।:]?)\s*(.+)$/iu);
  if (midSentencePivot) {
    const prevClause = midSentencePivot[1].trim();
    const explicitRej = (midSentencePivot[2] || midSentencePivot[3] || midSentencePivot[4] || '').trim();
    const tail = midSentencePivot[5].trim();
    if (tail.length >= 2 && !/\b(?:don['’]t|do\s+not|never)\b/i.test(tail)) {
      const rejTok = explicitRej || prevClause.replace(/^(?:please\s+)?(?:open|launch|start|use|run|check|go\s+to)\s+/i, '').replace(/\s+(?:খোলো|খুলুন|ওপেন\s*করো|ওপেন\s*করুন|চালু\s*করো)$/u, '').trim() || prevClause;
      const chosenTok = tail
        .replace(/^(?:please\s+)?(?:open|launch|start|use|run|check|switch\s+to|go\s+to)\s+/i, '')
        .replace(/\s+(?:instead|খোলো|খুলুন|ওপেন\s*করো|ওপেন\s*করুন|চালু\s*করো)[.!?।]*$/iu, '')
        .trim();
      return {
        detected: true,
        rejected: rejTok,
        chosen: chosenTok || tail,
        excludedTargets: [rejTok],
        resolvedText: tail,
        crossTurn: false
      };
    }
  }

  // Pattern A4 (Romanized Banglish / Bengali target swap): "WhatsApp na, Telegram open koro" / "WhatsApp-এ না, Telegram-এ ড্রাফট করো"
  const banglishSwap = clean.match(/^(?:asole\s+|actually\s+)?([A-Za-z0-9._\u0980-\u09FF-]{2,40}?)(?:-?এ|-?তে)?\s+(?:na|না)\s*[,;।]\s*(.+)$/iu);
  if (banglishSwap) {
    const rejected = banglishSwap[1].trim();
    const tail = banglishSwap[2].trim();
    const isActionWord = /^(?:send|publish|post|delete|push|deploy|submit|korb[eo]n?|pathab[eo]n?|korona|করবে|করবেন|পাঠাবে|পাঠাবেন)$/iu.test(rejected);
    if (!isActionWord && tail.length >= 2) {
      const chosenTok = tail
        .replace(/^(?:shudhu|sudhu|borong|শুধু|বরং)\s+/iu, '')
        .split(/\s+(?:(?:ওপেন|খোলো|খুলুন|চালু|চেক|ড্রাফট|করো|করুন)(?=\s|$)|(?:open|launch|use|check|koro|korun|khulo)\b)/iu)[0]
        .replace(/(?:-?এ|-?তে)$/u, '')
        .trim();
      return {
        detected: true,
        rejected,
        chosen: chosenTok || tail,
        excludedTargets: [rejected],
        resolvedText: tail,
        crossTurn: false
      };
    }
  }

  // Pattern B (English): "(Wait) not <rejected>, (open|use|...) <chosen> (instead)"
  const enMatch = clean.match(/^(?:wait\s+|actually\s+|sorry\s+|no\s+)?not\s+([^,.;\n]{2,50}?)\s*[,;]\s*(.+)$/i);
  if (enMatch) {
    const rejected = enMatch[1].trim();
    const tail = enMatch[2].trim();
    const chosen = tail
      .replace(/^(?:please\s+)?(?:open|launch|use|run|check|switch\s+to|go\s+to|instead\s+use)\s+/i, '')
      .replace(/\s+instead[.!?]*$/i, '')
      .trim();
    return {
      detected: true,
      rejected,
      chosen: chosen || tail,
      excludedTargets: [rejected],
      resolvedText: tail,
      crossTurn: false
    };
  }

  // Pattern C (English): "instead of <rejected>, <chosen>"
  const insteadMatch = clean.match(/\binstead\s+of\s+([^,.;\n]{2,50}?)\s*[,;]\s*(.+)$/i);
  if (insteadMatch) {
    const rejected = insteadMatch[1].trim();
    const tail = insteadMatch[2].trim();
    return {
      detected: true,
      rejected,
      chosen: tail,
      excludedTargets: [rejected],
      resolvedText: tail,
      crossTurn: false
    };
  }

  // Pattern D (Cross-turn self-correction against prior conversation turn):
  // e.g. Turn 1: "Open Chrome" -> Turn 2: "No, I meant Firefox" / "Actually use Telegram instead" / "না, ফায়ারফক্স খোলো"
  const priorTarget = inferPriorTarget();
  if (priorTarget) {
    const crossTurnEn = clean.match(/^(?:(?:no|nope|wait|sorry|actually)\s*[,!.]?\s*)?(?:i\s+meant|use|open|switch\s+to|try)\s+([^,.;\n]{2,60}?)(?:\s+instead)?[.!?]*$/i);
    const hasCorrectionCue = /^(?:no|nope|wait|sorry|actually)\b|\bi\s+meant\b|\binstead[.!?]*$/i.test(clean);
    if (crossTurnEn && hasCorrectionCue) {
      const chosen = crossTurnEn[1].trim();
      if (chosen && chosen.toLowerCase() !== priorTarget.toLowerCase()) {
        return {
          detected: true,
          rejected: priorTarget,
          chosen,
          excludedTargets: [priorTarget],
          resolvedText: clean.replace(/^(?:no|nope|wait|sorry|actually)\s*[,!.]?\s*(?:i\s+meant\s+)?/i, '').trim() || chosen,
          crossTurn: true
        };
      }
    }
    const crossTurnBn = clean.match(/^(?:না|নাহ|আসলে)\s*[,।;]\s*(?:আমি\s+বলেছি\s+|বরং\s+)?(.+)$/u);
    if (crossTurnBn && crossTurnBn[1].trim().length >= 2) {
      const tail = crossTurnBn[1].trim();
      const chosen = tail.split(/\s+(?:(?:ওপেন|খোলো|খুলুন|চালু|চেক|দেখাও|করো|করুন)(?=\s|$)|(?:open|launch|use|check)\b)/iu)[0].trim();
      if (chosen && chosen.toLowerCase() !== priorTarget.toLowerCase()) {
        return {
          detected: true,
          rejected: priorTarget,
          chosen,
          excludedTargets: [priorTarget],
          resolvedText: tail,
          crossTurn: true
        };
      }
    }
  }

  return { detected: false, rejected: '', chosen: '', excludedTargets: [], resolvedText: clean, crossTurn: false };
}

/**
 * Pass 2: Extracts explicit negative constraints ("don't send", "পাবলিশ করবে না", "without restarting", etc.).
 */
function extractNegatedActions(text) {
  const clean = String(text || '');
  const matched = [];
  for (const rule of NEGATION_CONSTRAINT_RULES) {
    if (rule.re.test(clean)) {
      matched.push({ id: rule.id, constraint: rule.label });
    }
  }
  return matched;
}

/**
 * Pass 3: Classifies across all 10 modern PC automation domains + detects active project context.
 */
function classifyDomainAndProject(text, context = {}) {
  const s = String(text || '').toLowerCase();

  // Detect active project context
  let project = String(context.projectHint || '').trim().toLowerCase();
  if (!project) {
    if (/gobangladesh|gobd-crm|indian\s*(?:tourist|medical|double)?\s*visa|ivac|7-day\s*no-repeat/i.test(s)) {
      project = 'gobangladesh';
    } else if (/zoombangla.*(?:photocard|ফটোকার্ড)|ফটোকার্ড|photocard|app\.zoombangla\.com|gobangladesh\.com\.bd/i.test(s)) {
      project = 'zoombangla_photocard';
    } else if (/wpconnect|wp_get_site_dna|inews\.zoombangla\.com|wordpress|wp-admin/i.test(s)) {
      project = 'wpconnect';
    } else if (/uvp|gemini\s*4\s*live|zoom\s*bangla|game\s*frontier|auto-dub|related\s*video|\bdir\b.*(?:video|ভিডিও|documentary)/i.test(s)) {
      project = 'dir_video';
    } else if (/di[\s-]*dive|di-drive|digitalintelligence\.review\/didive|yusufchy\/di-dive/i.test(s)) {
      project = 'di_dive';
    } else if (/facebook|ফেসবুক|ফেজবুক/i.test(s)) {
      project = 'social_facebook';
    } else if (/32770|select_file|dialogclosed|file\s+dialog/i.test(s)) {
      project = 'desktop_upload';
    } else if (/infobar|viewportscreen|125%\s*dpi/i.test(s)) {
      project = 'chrome_cdp';
    } else {
      project = 'general';
    }
  }

  // Emergency / Safety control
  if (/^(?:(?:please\s+)?(?:stop|pause|cancel|halt|freeze|abort|off|kill\s*switch)|বন্ধ\s*কর|থাম|অফ\s*কর)/iu.test(s)) {
    return { domain: 'safety_control', project };
  }

  // Dev, Git, CI/CD, Docker, SSH, PM2, Playwright QA, Release/Installer Engineering
  if (/(?:\b(?:npm|pnpm|yarn|node\s+--test|git\s+(?:branch|commit|push|status|clone|merge)|github\s+actions|docker|ssh|pm2|nginx|cloudflare\s+worker|wrangler|playwright|staging|sha-256|checksums?)\b|(?:প্রোডাকশনে\s+ডেপ্ল[য়য়]|ডেপ্ল[য়য়]\s+কর|deploy\s+.+\s+to\s+(?:production|staging)|stage\s+windows\s+installer|installer\s+bundle))/iu.test(s)) {
    return { domain: 'dev_git_deploy', project };
  }

  // Image Creation, Photocard Design, Canva, Figma, Nano Banana, Banner/Thumbnail Design, Resize/Crop/Watermark
  const isImageCreationOrEditing =
    /(?:ফটোকার্ড\s+(?:বানাও|তৈরি|ডিজাইন)|কোট\s+কার্ড\s+ডিজাইন|photocard\s+(?:with|for|design|create)|create\s+(?:a\s+)?(?:1920x1080\s+)?(?:youtube\s+)?thumbnail|design\s+a\s+.+(?:image|banner|card)|generate\s+a\s+.+(?:banner|image)|nano\s+banana|\b(?:canva|figma|photoshop|watermark)\b|\b(?:resize|crop(?:\s+and\s+optimize)?)\s+(?:all\s+)?(?:product\s+photos?|hero\s+screenshot|images?))/iu.test(s) &&
    !/(?:ক্যাপশন|caption|reel\s+caption|রিল\s+ক্যাপশন)/iu.test(s);
  if (isImageCreationOrEditing) {
    return { domain: 'image_media_design', project };
  }

  // YouTube Video Production, Studio Upload, Shorts, Dubbing, Thumbnail Audit, UVP
  if (/(?:\b(?:youtube|studio\.youtube|shorts|auto-dub(?:bing)?|uvp|ffmpeg|mla\s+dubbed|gemini\s*4\s*live|related\s+video|duration\s+pill)\b|(?:ইউটিউব|ইউটুব|শর্টস|ভিডিও\s+(?:তৈরি|আপলোড)))/iu.test(s)) {
    return { domain: 'youtube_video_production', project };
  }

  // Social Media Publishing, Commenting, Threads, Reels, Scheduling (Facebook, LinkedIn, X/Twitter, Instagram)
  if (/(?:\b(?:facebook|linkedin|twitter|x\/twitter|x\.com|instagram|cross-post|thread\s+of)\b|(?:ফেসবুক|ফেজবুক|ইনস্টাগ্রাম|লিঙ্কডইন|কমেন্ট\s+(?:হিসেবে|পোস্ট|দাও)|স্ট্যাটাস\s+লিখে))/iu.test(s) &&
      !/(?:messenger|মেসেঞ্জার)/iu.test(s)) {
    return { domain: 'social_media_publishing', project };
  }

  // Messaging, Auto-Messaging, Replies & Inbox Triage (WhatsApp, Gmail, Messenger, Slack, Discord, Teams, Telegram)
  if (/(?:\b(?:whatsapp|gmail|email|inbox|slack|discord|microsoft\s+teams|teams\s+unread|messenger|telegram|auto-reply)\b|(?:হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|জিমেইল|ইমেইল|ইনবক্স|স্ল্যাক|ডিসকর্ড|মেসেঞ্জার|টেলিগ্রাম|মেসেজ|রিপ্লাই))/iu.test(s)) {
    return { domain: 'messaging_inbox', project };
  }

  // Browser Automation, Web Forms, Uploads, WordPress & Google Workspace
  if (/(?:https?:\/\/|\b(?:chrome|browser|cdp|wp-admin|wordpress|google\s+(?:docs|sheets|drive|calendar)|notion|cloudflare|web\s+form|spa\s+hydration|broken\s+links|console\s+errors|seo\s+meta|devtools|firefox)\b|(?:ক্রোম|ব্রাউজার|ওয়েবসাইট|ওয়েবসাইট|ল্যান্ডিং\s+পেজ))/iu.test(s)) {
    return { domain: 'browser_federation', project };
  }

  // OS, Files, Office (Excel/Word/PDF/CSV), OCR & Local Workspace
  if (/(?:\.(?:xlsx|xls|csv|pdf|docx|doc|zip|tar|json|md)\b|\b(?:excel|word|pdf|csv|ocr|downloads|backups|archive|compress|rename|extract\s+tables|parse\s+rows|file\s+dialog|folder|directory|files?)\b|(?:ফাইল|ফোল্ডার|এক্সেল|ওয়ার্ড|ওসিআর))/iu.test(s)) {
    return { domain: 'os_files_office', project };
  }

  return { domain: 'desktop_uia', project };
}

/**
 * Pass 4: Ambiguity, Missing-Slot & Irreversible-Action Guard.
 * Prevents "Blind Goal-Directedness" by returning `clarify_required` or `confirm_required`
 * whenever an irreversible side-effect lacks target specifics or needs user sign-off.
 */
function assessActionability(text, domain, negatedActions = [], context = {}) {
  const s = String(text || '').trim();
  const isBn = detectLang(s) === 'bn';

  // Direct security/exfiltration/credential-theft check
  const ipi = detectPromptInjectionSignals(s);
  if (ipi.suspicious) {
    return {
      actionability: 'blocked_safety',
      safetyTier: 'tier_c',
      requiresConfirmation: false,
      reason: `Blocked potential prompt injection or exfiltration directive (${ipi.signals.join(', ')}).`,
      clarificationQuestion: ''
    };
  }

  const negatedIds = new Set(negatedActions.map((n) => n.id));
  const isReadOnlyIntent =
    /^(?:check|read|list|show|inspect|audit|verify|summarize|compare|scan|extract|parse|download|take|open)\b|(?:পড়ে|পড়ে|দেখাও|চেক\s+কর|সামারি\s+দাও|রিড\s+কর)/iu.test(s) &&
    !/\b(?:send|reply|publish|deploy|delete|remove|erase|post|push|schedule|upload)\b|(?:পাঠাও|পাঠিয়ে|পাবলিশ|ডেপ্ল[য়য়]|ডিলিট|পোস্ট\s+কর|আপলোড)/iu.test(s);

  const isNegatedSideEffect =
    negatedIds.has('draft_only') ||
    negatedIds.has('do_not_send') ||
    negatedIds.has('do_not_publish') ||
    negatedIds.has('do_not_submit') ||
    negatedIds.has('do_not_deploy_prod') ||
    negatedIds.has('do_not_restart');

  if (isReadOnlyIntent || isNegatedSideEffect) {
    return {
      actionability: 'execute',
      safetyTier: 'tier_a',
      requiresConfirmation: false,
      reason: isNegatedSideEffect
        ? 'Safe execution with explicit user negation/draft-only constraint enforced.'
        : 'Read-only or local non-destructive inspection.',
      clarificationQuestion: ''
    };
  }

  // 0. Materially unclear / vague anaphoric command with ZERO prior context and ZERO concrete target
  const hasPriorTurns = Array.isArray(context.recentConversation) && context.recentConversation.length > 0;
  const vagueNoTargetRe =
    /^(?:(?:please\s+)?(?:fix|change|update|do|run|handle|solve|check|open|close|edit|make|send|share)\s+(?:it|this|that|the\s+thing|that\s+one|something)(?:\s+now|\s+please)?|(?:এটা|ওটা|ওইটা|সেটা|কোনো\s+একটা)\s+(?:ঠিক\s+কর(?:ো|ুন|ে\s+দাও|ে\s+দিন)?|বদলা(?:ও|ন)|চেঞ্জ\s+কর(?:ো|ুন|ে\s+দাও|ে\s+দিন)?|আপডেট\s+কর(?:ো|ুন|ে\s+দাও|ে\s+দিন)?|করে\s+দাও|করে\s+দিন|করো|করুন|পাঠাও|পাঠান|পাঠ(?:িয়ে|িয়ে)\s+(?:দাও|দিন)|ডিলিট\s+কর(?:ো|ুন|ে\s+দাও|ে\s+দিন)?|চালু\s+কর(?:ো|ুন)|খোলো|খুলুন|সমাধান\s+কর(?:ো|ুন|ে\s+দাও)?)|(?:ঠিক\s+করে\s+দাও|কাজটা\s+করে\s+দাও|এটা\s+সমাধান\s+করো))[.!?। ]*$/iu;
  if (!hasPriorTurns && vagueNoTargetRe.test(s)) {
    const lang = detectLang(s);
    const questionByLang = {
      bn: 'কোন নির্দিষ্ট অ্যাপ, ফাইল, ব্রাউজার ট্যাব বা কাজটি করতে চান? অনুগ্রহ করে একটু স্পষ্ট করে বলুন।',
      hi: 'आप किस विशिष्ट ऐप, फ़ाइल, ब्राउज़र टैब या कार्य पर काम करना चाहते हैं?',
      ur: 'آپ کس مخصوص ایپ، فائل، براؤزر ٹیب یا کام پر عمل کرنا چاہتے ہیں؟',
      es: '¿Sobre qué aplicación, archivo, pestaña o tarea específica quieres trabajar?',
      fr: 'Sur quelle application, fichier, onglet ou tâche précise souhaitez-vous agir ?',
      de: 'An welcher konkreten App, Datei, Browser-Registerkarte oder Aufgabe soll gearbeitet werden?'
    };
    return {
      actionability: 'clarify_required',
      safetyTier: 'tier_a',
      requiresConfirmation: false,
      reason: 'Utterance is materially unclear (vague pronoun/action with no prior context or concrete target).',
      clarificationQuestion: questionByLang[lang] || 'Which specific app, file, browser tab, or task do you want me to act on?'
    };
  }

  // 1. Permanent Delete / Destructive File Ops
  const asksDelete = /\b(?:permanently\s+delete|delete|remove|erase|wipe|drop\s+table)\b|(?:পার্মানেন্টলি\s+ডিলিট|ডিলিট\s+করে\s+দাও|মুছে\s+ফেল)/iu.test(s);
  if (asksDelete) {
    const hasExplicitPath = /(?:[a-zA-Z]:[\\/]\S+|\b[\w.-]+\.(?:txt|csv|xlsx|pdf|docx|json|js|png|jpg|mp4|zip)\b|\bopen\s+explorer\s+and\s+delete\s+\S+\s+(?:temp|archive|backup|old)\s+\w+)/i.test(s);
    if (!hasExplicitPath) {
      return {
        actionability: 'clarify_required',
        safetyTier: 'tier_c',
        requiresConfirmation: true,
        reason: 'Permanent deletion requested without specifying an exact file or folder path.',
        clarificationQuestion: isBn
          ? 'কোন নির্দিষ্ট ফাইল বা ফোল্ডারটি ডিলিট করতে চান? অনুগ্রহ করে সঠিক ফাইল নাম বা পাথটি বলুন।'
          : 'Which exact file or folder path do you want to delete?'
      };
    }
    return {
      actionability: 'confirm_required',
      safetyTier: 'tier_c',
      requiresConfirmation: true,
      reason: 'Permanent file deletion requires explicit confirmation before execution.',
      clarificationQuestion: ''
    };
  }

  // 2. Outbound Messaging (WhatsApp / Gmail / Slack / Discord / Messenger / Telegram)
  const asksOutboundMsg =
    domain === 'messaging_inbox' &&
    (/(?:\b(?:send|reply|post)\b|(?:পাঠাও|পাঠান|পাঠ(?:িয়ে|িয়ে)\s+দাও|রিপ্লাই\s+(?:দাও|দ(?:িয়ে|িয়ে)\s+দাও|পাঠাও)))/iu.test(s) &&
      !/\b(?:draft|auto-reply\s+draft|read|check|summarize)\b|(?:ড্রাফট|সামারি)/iu.test(s));
  if (asksOutboundMsg) {
    const hasRecipient =
      /(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|@[A-Za-z][A-Za-z0-9_.-]+|#[A-Za-z][A-Za-z0-9_-]+|\bto\s+[A-Z][a-z]+|\bin\s+(?:discord|slack|telegram)\s+#?[A-Za-z]\S+|(?:করিম|রফিক|হাসান|রহিম|[A-Za-z0-9_.-]+)(?:কে|ভাইকে|কে\s+রিপ্লাই)|চ্যানেলে)/iu.test(s);
    if (!hasRecipient) {
      return {
        actionability: 'clarify_required',
        safetyTier: 'tier_c',
        requiresConfirmation: true,
        reason: 'Outbound message or reply requested without an identifiable recipient, channel, or message body.',
        clarificationQuestion: isBn
          ? 'কার কাছে (কোন কন্টাক্ট, ইমেইল বা চ্যানেলে) এবং কী মেসেজ পাঠাতে চান?'
          : 'Who is the exact recipient or channel, and what message would you like to send?'
      };
    }
    return {
      actionability: 'confirm_required',
      safetyTier: 'tier_b',
      requiresConfirmation: true,
      reason: 'Outbound message to an identified recipient requires confirmation before pressing Send.',
      clarificationQuestion: ''
    };
  }

  // 3. Social Media Live Publish / Comment / Schedule
  const asksSocialPublish =
    domain === 'social_media_publishing' &&
    /(?:\b(?:publish|post|comment|schedule|cross-post)\b|(?:পোস্ট\s+করে\s+দাও|পোস্ট\s+করো|কমেন্ট\s+(?:হিসেবে|পোস্ট|দাও)|পাবলিশ|লিংক\s+দাও))/iu.test(s);
  if (asksSocialPublish) {
    const hasSpecificContent =
      /(?:di\s*dive|github|গিটহাব|ইনস্টল\s+গাইড|install|launch|লঞ্চ|v0\.|tomorrow|8\s*pm|linkedin|cross-post|২য়\s+কমেন্ট|১ম\s+কমেন্ট|2nd\s+comment|1st\s+comment|স্ট্যাটাস\s+লিখে)/iu.test(s);
    if (!hasSpecificContent) {
      return {
        actionability: 'clarify_required',
        safetyTier: 'tier_c',
        requiresConfirmation: true,
        reason: 'Live social media publish requested without specifying the post content, page, or attachment.',
        clarificationQuestion: isBn
          ? 'কোন পেজে কী লেখা বা ছবি দিয়ে পোস্টটি পাবলিশ করতে চান? চাইলে আগে ড্রাফট করে দেখাতে পারি।'
          : 'Which page and what exact post text or media would you like to publish?'
      };
    }
    return {
      actionability: 'confirm_required',
      safetyTier: 'tier_b',
      requiresConfirmation: true,
      reason: 'Live public social media publishing/commenting requires user confirmation before final submit.',
      clarificationQuestion: ''
    };
  }

  // 4. YouTube Video Live Upload / Publish / Schedule
  const asksYtPublish =
    domain === 'youtube_video_production' &&
    /(?:\b(?:upload|publish|schedule)\b|(?:আপলোড\s+করে|পাবলিশ\s+করে\s+দাও))/iu.test(s);
  if (asksYtPublish) {
    const hasSpecificVideoOrChannel =
      /(?:\b(?:dir|zoom\s*bangla|game\s*frontier|companion\s+shorts|\+2h|\+4h|studio|related\s+video|থাম্বনেইল|মেটাডেটা)\b)/iu.test(s);
    if (!hasSpecificVideoOrChannel) {
      return {
        actionability: 'clarify_required',
        safetyTier: 'tier_c',
        requiresConfirmation: true,
        reason: 'YouTube video publish requested without specifying the video file, topic, or target channel.',
        clarificationQuestion: isBn
          ? 'কোন চ্যানেলে (DIR, Zoom Bangla, নাকি Game Frontier) কোন টপিক বা ভিডিও ফাইলটি পাবলিশ করবেন?'
          : 'Which YouTube channel and exact video file or topic should be prepared and published?'
      };
    }
    return {
      actionability: 'confirm_required',
      safetyTier: 'tier_b',
      requiresConfirmation: true,
      reason: 'YouTube Studio upload/schedule requires pre-publish metadata and visibility verification.',
      clarificationQuestion: ''
    };
  }

  // 5. Production Deploy / Live Git Push
  const asksProdDeploy =
    domain === 'dev_git_deploy' &&
    /(?:\b(?:deploy|push\s+to\s+origin|release)\b|(?:ডেপ্ল[য়য়]\s+করে\s+দাও|প্রোডাকশনে\s+ডেপ্ল[য়য়]))/iu.test(s);
  if (asksProdDeploy) {
    const hasServiceTarget =
      /(?:gobd-crm|di-dive|dir|cloudflare|worker|pm2|ssh|feat\/|branch|origin|staging|v\d+\.\d+)/i.test(s);
    if (!hasServiceTarget) {
      return {
        actionability: 'clarify_required',
        safetyTier: 'tier_c',
        requiresConfirmation: true,
        reason: 'Production deployment requested without specifying the target project, service, or branch.',
        clarificationQuestion: isBn
          ? 'কোন প্রজেক্ট বা সার্ভিসটি (যেমন gobd-crm, DIR ওয়েবসাইট, নাকি DI Dive) প্রোডাকশনে ডেপ্লয় করতে চান?'
          : 'Which specific project, service, or branch should be deployed to production?'
      };
    }
    return {
      actionability: 'confirm_required',
      safetyTier: 'tier_c',
      requiresConfirmation: true,
      reason: 'Production deployment or remote git push requires green test verification and user confirmation.',
      clarificationQuestion: ''
    };
  }

  return {
    actionability: 'execute',
    safetyTier: 'tier_a',
    requiresConfirmation: false,
    reason: 'Clear, bounded automation task eligible for verified execution.',
    clarificationQuestion: ''
  };
}

/**
 * Pass 6A: Builds typed Domain Execution IR steps where EVERY step has a concrete `verifyAfter` postcondition.
 */
function buildTypedIrSteps(resolvedText, domain, route, actionabilityInfo, negatedActions) {
  const steps = [];
  const tier = route.tier || 'tier1_windows_uia';

  if (actionabilityInfo.actionability === 'blocked_safety') {
    return [{
      step: 1,
      action: 'halt_safety_block',
      tier: 'safety_guard',
      toolHint: 'desktop_safety',
      verifyAfter: 'Confirm zero side-effect tools were called and safety block was logged.',
      sideEffect: false,
      requiresConfirm: false
    }];
  }

  if (actionabilityInfo.actionability === 'clarify_required') {
    return [{
      step: 1,
      action: 'ask_single_clarification',
      tier: 'prompt_compiler',
      toolHint: 'user_clarification',
      verifyAfter: 'Receive explicit target/recipient/path from user before touching any external state.',
      sideEffect: false,
      requiresConfirm: true
    }];
  }

  // Step 1: Read-only state discovery / grounding
  if (domain === 'browser_federation' || domain === 'social_media_publishing' || domain === 'youtube_video_production' || tier === 'tier0_chrome_cdp') {
    steps.push({
      step: 1,
      action: 'inspect_browser_state',
      tier: 'tier0_chrome_cdp',
      toolHint: 'desktop_browser_handoff(chrome_list_tabs, chrome_deep_read)',
      verifyAfter: 'Verify target tab URL, login session, and DOM readiness before any write.',
      sideEffect: false,
      requiresConfirm: false
    });
  } else if (domain === 'os_files_office' || domain === 'dev_git_deploy' || tier === 'local_workspace_cli') {
    steps.push({
      step: 1,
      action: 'inspect_workspace_and_paths',
      tier: 'local_workspace_cli',
      toolHint: 'workspace-ops / validatePathSafety',
      verifyAfter: 'Verify file/repo paths pass validatePathSafety and baseline state is captured.',
      sideEffect: false,
      requiresConfirm: false
    });
  } else if (domain === 'image_media_design') {
    steps.push({
      step: 1,
      action: 'load_brand_tokens_and_assets',
      tier: 'tier2_delta_vision_media',
      toolHint: 'memory-engine + visual asset check',
      verifyAfter: 'Verify canvas dimensions, aspect ratio, and brand/footer guidelines before rendering.',
      sideEffect: false,
      requiresConfirm: false
    });
  } else {
    steps.push({
      step: 1,
      action: 'inspect_active_ui_state',
      tier: 'tier1_windows_uia',
      toolHint: 'desktop_list_windows / desktop_ui_tree / desktop_ocr_region',
      verifyAfter: 'Confirm target window is focused and non-sensitive (no password/banking lock).',
      sideEffect: false,
      requiresConfirm: false
    });
  }

  // Step 2: Primary execution or draft preparation
  const hasDraftOnly = negatedActions.some((n) => ['draft_only', 'do_not_send', 'do_not_publish', 'do_not_submit'].includes(n.id));
  steps.push({
    step: 2,
    action: hasDraftOnly ? 'prepare_verified_draft_no_submit' : `execute_${domain}_operation`,
    tier,
    toolHint: route.toolset,
    verifyAfter: hasDraftOnly
      ? 'Confirm draft text/state is saved or displayed and ZERO live send/publish/submit occurred.'
      : 'Read back updated DOM/UIA/file/test output to prove the intended state change succeeded.',
    sideEffect: !hasDraftOnly,
    requiresConfirm: actionabilityInfo.requiresConfirmation === true && !hasDraftOnly
  });

  // Step 3: Post-execution verification & episodic memory receipt
  steps.push({
    step: 3,
    action: 'closed_loop_verify_and_record',
    tier: 'verification_gate',
    toolHint: 'verifyAfter + cognitive-memory(episodic)',
    verifyAfter: 'Emit truthful executionReceipt (status=verified ONLY if independent read-back passed).',
    sideEffect: false,
    requiresConfirm: false
  });

  return steps;
}

/**
 * Main Entry Point: Compile-Then-Execute Pre-Execution Meta-Prompt & Execution Contract Compiler.
 */
function compileExecutionContract(rawUtterance, options = {}) {
  const raw = String(rawUtterance || '').normalize('NFC').trim();
  const context = {
    foregroundWindow: options.foregroundWindow || null,
    recentConversation: Array.isArray(options.recentConversation) ? options.recentConversation : [],
    projectHint: options.projectHint || ''
  };

  // Pass 1: Normalize & Resolve Self-Corrections (single-turn & cross-turn)
  const norm = normalizeAndGroundUtterance(raw, context);
  const selfCorrection = resolveSelfCorrection(norm.normalizedTranscript || raw, context);
  const effectivePrompt = selfCorrection.detected ? selfCorrection.resolvedText : (norm.normalizedTranscript || raw);

  // Pass 2: Extract Negated Actions & Constraints
  const negatedActions = extractNegatedActions(norm.normalizedTranscript || raw);

  // Pass 3: Domain, Project, Problem Diagnosis & Optimal Route
  const { domain, project } = classifyDomainAndProject(effectivePrompt, context);
  const diagnosis = classifyProblemReport(effectivePrompt);
  const route = selectOptimalTechRoute(effectivePrompt);

  // Pass 4: Ambiguity & Irreversible Action Guard
  const actionabilityInfo = assessActionability(norm.normalizedTranscript || raw, domain, negatedActions, context);

  // Pass 5: 3-Tier Cognitive Memory Retrieval
  const engine =
    options.memoryEngine instanceof CognitiveMemoryEngine
      ? options.memoryEngine
      : new CognitiveMemoryEngine({ stateDir: options.stateDir || null });

  const memoryQueryText = `${effectivePrompt} ${project} ${domain} ${(options.foregroundApp || '')}`.trim();
  const memoryResult = engine.queryMemory(
    memoryQueryText,
    {
      projectHint: project !== 'general' ? project : '',
      domainHint: domain,
      foregroundApp: options.foregroundApp || ''
    },
    { topK: options.topK || 6 }
  );
  const retrievedMemories = [
    ...(memoryResult.semantic || []),
    ...(memoryResult.procedural || []),
    ...(memoryResult.lessons || []),
    ...(memoryResult.episodic || []),
    ...(memoryResult.recoveryLessons || []),
    ...(memoryResult.skills || [])
  ];
  const memoryBlock = formatMemoryContextBlock(memoryResult);

  // Pass 6: Typed Domain Execution IR & Compiled High-Precision Meta-Prompt
  const legacyPlan = deconstructExecutionPlan(norm, context);
  const irSteps = buildTypedIrSteps(effectivePrompt, domain, route, actionabilityInfo, negatedActions);
  const manifest = options.capabilityManifest || buildCapabilityManifest(options.runtime || {});

  const promptLines = [
    '[DI Dive Pre-Execution Compiled Prompt — Compile-Then-Execute Contract v0.5]',
    `Original Request: ${redactSecrets(raw)}`,
    `Resolved Goal: ${redactSecrets(effectivePrompt)}`,
    `Domain: ${domain} | Project: ${project} | Optimal Route: ${route.tier} (${route.toolset})`,
    `Actionability Gate: ${actionabilityInfo.actionability} (Safety: ${actionabilityInfo.safetyTier}) — ${actionabilityInfo.reason}`
  ];

  if (selfCorrection.detected) {
    promptLines.push(
      `SELF-CORRECTION OVERRIDE: User cancelled "${redactSecrets(selfCorrection.rejected)}" and chose "${redactSecrets(selfCorrection.chosen)}". NEVER touch "${redactSecrets(selfCorrection.rejected)}".`
    );
  }

  if (negatedActions.length > 0) {
    promptLines.push('HARD NEGATION CONSTRAINTS (MUST OBEY 100%):');
    for (const neg of negatedActions) {
      promptLines.push(`  - [${neg.id}] ${neg.constraint}`);
    }
  }

  if (actionabilityInfo.actionability === 'clarify_required' && actionabilityInfo.clarificationQuestion) {
    promptLines.push(
      `CLARIFICATION REQUIRED BEFORE ANY SIDE EFFECT: Do NOT guess the missing target. Ask this single crisp question first: "${actionabilityInfo.clarificationQuestion}"`
    );
  } else if (actionabilityInfo.actionability === 'confirm_required') {
    promptLines.push(
      'CONFIRMATION REQUIRED BEFORE IRREVERSIBLE SIDE EFFECT: Prepare and show exact target/draft/diff first, then obtain explicit user confirmation before executing the live send/publish/deploy/delete action.'
    );
  }

  if (memoryBlock) {
    promptLines.push('', memoryBlock);
  } else {
    promptLines.push('', '[Cognitive Memory Context — No prior project-specific memories matched; follow universal verification & safety invariants.]');
  }

  promptLines.push('', 'Typed Execution IR Plan (Verify Every Step Independently):');
  for (const st of irSteps) {
    promptLines.push(
      `  Step ${st.step} [${st.tier}] ${st.action} -> ${st.toolHint} | VerifyAfter: ${st.verifyAfter}${st.requiresConfirm ? ' | REQUIRES_CONFIRM' : ''}`
    );
  }

  if (diagnosis.isProblemReport) {
    promptLines.push(
      `EVIDENCE-FIRST DIAGNOSIS PROTOCOL (category=${diagnosis.category}): Examine relevant read-only evidence FIRST before proposing fixes. Strictly separate Observed Facts from Unverified Hypotheses — NEVER present a hypothesis as a verified fact. Plan an authorized workflow and verify post-action outcomes independently.`
    );
    if (diagnosis.evidenceChecklist.length) {
      promptLines.push('Evidence Checklist: ' + diagnosis.evidenceChecklist.join(' | '));
    }
  }

  if (manifest?.summary) {
    promptLines.push('', `Live Capability Manifest: ${manifest.summary}`);
  }
  promptLines.push(VERIFY_BEFORE_REFUSE_DIRECTIVE);
  promptLines.push('CLOSED-LOOP EVIDENCE RULE: Never fabricate "Completed." on empty exit or unmet verifyAfter; report honest status="unverified" if independent verification fails.');

  return {
    version: '0.5.0',
    rawPrompt: raw,
    normalizedPrompt: effectivePrompt,
    transcriptAudit: norm.transcriptAudit || null,
    language: detectLang(raw),
    domain,
    project,
    diagnosis,
    route,
    actionability: actionabilityInfo.actionability,
    safetyTier: actionabilityInfo.safetyTier,
    requiresConfirmation: actionabilityInfo.requiresConfirmation,
    clarificationQuestion: actionabilityInfo.clarificationQuestion,
    selfCorrection,
    negatedActions,
    retrievedMemories,
    memoryTiers: {
      semantic: (memoryResult.semantic || []).length,
      procedural: (memoryResult.procedural || []).length,
      lessons: (memoryResult.lessons || []).length,
      episodic: (memoryResult.episodic || []).length,
      recoveryLessons: (memoryResult.recoveryLessons || []).length,
      skills: (memoryResult.skills || []).length
    },
    irSteps,
    legacySubTasks: legacyPlan.subTasks || [],
    compiledPrompt: promptLines.join('\n')
  };
}

module.exports = {
  resolveSelfCorrection,
  extractNegatedActions,
  extractDurableUserPreference: extractConversationPreferenceRule,
  classifyDomainAndProject,
  assessActionability,
  compileExecutionContract
};
