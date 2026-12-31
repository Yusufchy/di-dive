const DEFAULT_VOICE_TTL_MS = 20000;

function isVoiceOptionExpired(options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  if (Number.isFinite(options.expiresAtMs)) {
    return nowMs > options.expiresAtMs;
  }
  const rawIssued =
    Number.isFinite(options.issuedAtMs) ? options.issuedAtMs
    : Number.isFinite(options.timestampMs) ? options.timestampMs
    : Number.isFinite(options.clientTimestampMs) ? options.clientTimestampMs
    : typeof options.issuedAt === 'string' ? Date.parse(options.issuedAt)
    : NaN;
  if (!Number.isFinite(rawIssued)) return false;
  const rawTtl = Number(options.ttlMs ?? options.maxAgeMs);
  const ttlMs = Number.isFinite(rawTtl) && rawTtl > 0 ? Math.min(90000, rawTtl) : DEFAULT_VOICE_TTL_MS;
  return nowMs > rawIssued + ttlMs;
}

// Shared fail-closed voice admission: explicit HUD push-to-talk passes straight to the Host Agent; hands-free requires wake word.
function classifyVoiceInput(raw, options = {}) {
  let text = String(raw || '').normalize('NFKC').trim();
  const wake = /^(?:hey\s+|okay\s+|ok\s+)?(?:di[\s-]*dive|di[\s-]*drive|ডি\s*(?:আই\s*)?(?:ডাইভ|ড্রাইভ))[\s,:.!।?-]*/iu;
  const addressed = wake.test(text);
  const stripped = addressed ? text.replace(wake, '').trim() : text;
  if (addressed && (!stripped || !/^(?:দিয়ে|দিয়ে|থেকে|ছাড়া|ছাড়া|এর|কে)(?:\s|$)/u.test(stripped))) text = stripped;
  const explicit = options.explicit === true;
  if (!explicit && !addressed) return {accepted:false, reason:'wake_required'};
  if (!text || text.length > 3000) return {accepted:false, reason:'empty_or_invalid'};
  // Emergency voice commands take priority over noisy confidence scores and TTL gates, after wake checks.
  if (/^(?:(?:please\s+)?(?:stop|pause|cancel|halt|freeze|abort|off|turn off|kill switch)|(?:এখনই\s+|এখন\s+)?(?:কাজ\s+)?(?:থামুন|থামো|বন্ধ করুন|বন্ধ করো|বন্ধ করেন|থামেন|স্টপ|অফ করো|অফ করুন))(?:\s+(?:করেন|করুন|করো|এখনই|এখন|now|immediately|right\s+now|everything|all|di\s*dive|di\s*drive))*[.!?। ]*$/iu.test(text)) return {accepted:true,text,addressed,isEmergencyStop:true};
  // Reject stale queued voice commands that arrived or finished transcribing beyond their freshness TTL.
  if (isVoiceOptionExpired(options)) return {accepted:false, expired:true, reason:'stale_command_expired'};
  // Reject PURE negations (where every clause prohibits action), while allowing partial negations
  // with an explicit positive alternative clause (e.g. "পাবলিশ করবে না, শুধু ড্রাফট সেভ করো" / "ড্রাফট লেখো কিন্তু সেন্ড করবে না").
  const negClauses = text.split(/\s*[,;.।]\s*|\s+(?:but|instead|কিন্তু|তবে)\s+/iu).map((c) => c.trim()).filter(Boolean);
  const singleNegClauseRe = /^(?:(?:please\s+)?(?:do not|don't|don’t|never)\s+.+|(?:কিছুই|কিছু)\s+করবেন\s+না|.*(?:খুলবেন|খুলো|পাঠাবেন|পাঠিও|পাঠাও|পাঠাবে|চালাবেন|করবেন|করো|করেন|দিবেন|দিও|করবে)\s+না)[.!?। ]*$/iu;
  if (negClauses.length > 0 && negClauses.every((c) => singleNegClauseRe.test(c))) return {accepted:false,reason:'negated_command'};
  // Explicit HUD Mic / Push-to-Talk: NEVER require wake word and NEVER drop natural/open-ended speech via regexes!
  if (explicit) return {accepted:true,text,addressed,explicit:true,source:options.source||'hud_mic'};
  if (Number.isFinite(options.confidence) && options.confidence > 0 && options.confidence < 0.55) return {accepted:false, reason:'low_confidence'};
  const action = /\b(?:open|undo|reload|maximize|minimize|list|close|click|type|scroll|move|launch|find|search|check|show|read|write|save|rename|create|delete|remove|install|update|fix|test|run|start|stop|pause|cancel|continue|resume|copy|paste|select|switch|navigate|refresh|download|upload|go|press|send|change|edit|build|review|correct|calculate|compute|solve|add|subtract|multiply|divide|status|progress|why|what|how|where|off|schedule|publish|deploy|extract|audit|verify|generate|design|crop|resize|compress|summarize|draft|comment|post|stage|inspect|compare|parse|optimize|link|cross-post|push|commit|merge|reply)\b|(?:খুল|খোল|ঢুক|বন্ধ|ক্লিক|টাইপ|স্ক্রল|মুভ|সরান|দেখ|খুঁজ|চেক|লিখ|পড়|পড়|সেভ|রিনেম|তৈরি|বানা|সাজা|ডিলিট|রিমুভ|ইনস্টল|আপডেট|ঠিক কর|টেস্ট|চালু|শুরু|থাম|বাতিল|কন্টিনিউ|কপি|পেস্ট|সিলেক্ট|বদল|যাচাই|পাঠা|হিসাব|গণনা|যোগ|বিয়োগ|বিয়োগ|গুণ|ভাগ|কাজ কর|কাজ করে|করতে|করার|লিখে|পাঠিয়ে|পাঠিয়ে|করুন|করেন|করো|করবে|অফ|কোথায়|কোথায়|কেন|কিভাবে|কীভাবে|কতদূর|ড্রাফট|শিডিউল|পাবলিশ|কমেন্ট|পোস্ট|ডেপ্ল[য়য়]|আপলোড|ডাউনলোড|এক্সপোর্ট|রিসাইজ|ক্রপ|সামারি|রিপ্লাই|রাখো|রাখুন)/iu;
  const task = /\b(?:gmail|email|inbox|app|file|folder|window|screen|browser|chrome|project|task|work|code|command|desktop|notepad|calculator|calc|excel|word|powerpoint|paint|explorer|terminal|vscode|youtube|settings|page|website|mouse|cursor|test|progress|status|error|button|tab|facebook|instagram|linkedin|twitter|x\.com|slack|discord|teams|messenger|studio|shorts|thumbnail|photocard|canva|figma|photoshop|nano\s+banana|docker|github|worker|cloudflare|server|pm2|nginx|uvp|ffmpeg|dub|dubbing|srt|installer|checksum|banner|image|photo|video|audio|draft|comment|status|reel|thread|report|csv|pdf|xlsx|docx|backup|logs|branch|production|staging|playwright)\b|(?:অ্যাপ|ইমেইল|জিমেইল|মেইল|ইনবক্স|ফাইল|ফোল্ডার|উইন্ডো|স্ক্রিন|ব্রাউজার|প্রজেক্ট|কাজ|কোড|কমান্ড|ডেস্কটপ|নোটপ্যাড|ক্যালকুলেটর|এক্সেল|ওয়ার্ড|ওয়ার্ড|পাওয়ারপয়েন্ট|পেইন্ট|এক্সপ্লোরার|টার্মিনাল|ইউটিউব|ইউটুব|মাউস|কার্সর|সেটিং|পেজ|পেইজ|ওয়েব|ওয়েব|টেস্ট|অগ্রগতি|সমস্যা|বাটন|ট্যাব|ফেসবুক|ফেজবুক|ইনস্টাগ্রাম|লিঙ্কডইন|স্ল্যাক|ডিসকর্ড|মেসেঞ্জার|ফটোকার্ড|কোট\s+কার্ড|থাম্বনেইল|ভিডিও|শর্টস|প্রোডাকশন|সার্ভার|গিটহাব|ক্যানভা|ছবি|ইমেজ|কমেন্ট|স্ট্যাটাস|পোস্ট|ড্রাফট|চ্যানেল|লগ|ব্যাকআপ)/iu;
  const otherAction = /(?:\u0916\u094b\u0932|\u092c\u0902\u0926|\u0916\u094b\u091c|\u0932\u093f\u0916|\u092d\u0947\u091c|\u0926\u093f\u0916|\u0915\u0930\u094b|\u0915\u0940\u091c\u093f\u090f|\u6253\u5f00|\u5173\u95ed|\u641c\u7d22|\u53d1\u9001|\u70b9\u51fb|\u5199\u5165|\u958b\u3044\u3066|\u691c\u7d22|\u9001\u4fe1|\uC5F4\uC5B4|\uAC80\uC0C9|\u0627\u0641\u062a\u062d|\u0627\u0628\u062d\u062b|\u0623\u0631\u0633\u0644|\u06a9\u06be\u0648\u0644|\u0628\u06be\u06cc\u062c|\b(?:abre|abrir|busca|buscar|envia|enviar|escribe|cierra|ouvre|ouvrir|cherche|envoie|ferme|suche|sende|schließe|öffne|apri|cerca|invia|открой|найди|отправь)\b)/iu;
  const messageTask = /\b(?:whatsapp|telegram|message|chat|call|chrome|drive|contact|reply|mail)\b|(?:হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|হোয়াটসাপ|মেসেজ|বার্তা|চ্যাট|কল|ক্রোম|ড্রাইভ|আইডি|কনট্যাক্ট|রিপ্লাই)/iu;
  const spokenAction = /(?:যাও|যান|গিয়ে|গিয়ে|দাও|দিন|নাও|নিন|পাঠাতে|পাঠাইতে|পাঠাও|পাঠান|বলো|বলুন|বলেন|জানাও|জানান)/u;
  const conversational = /^(?:hello|hi|good morning|how are you|thank you|thanks|হ্যালো|হাই|কেমন আছেন|ধন্যবাদ)[.!?। ]*$/iu;
  const questionOnly = /^(?:why|what|how|where|কেন|কি|কী|কোথায়|কোথায়|কিভাবে|কীভাবে)/iu.test(text);
  if (conversational.test(text)) return {accepted:false, reason:'not_a_work_command'};
  const hasTask=task.test(text)||messageTask.test(text);
  const hasAction=action.test(text)||otherAction.test(text)||spokenAction.test(text);
  if (!hasAction || (questionOnly && !hasTask)) return {accepted:false, reason:'not_a_work_command'};
  return {accepted:true,text,addressed};
}
if (typeof module !== 'undefined' && module.exports) module.exports = {classifyVoiceInput, isVoiceOptionExpired, DEFAULT_VOICE_TTL_MS};