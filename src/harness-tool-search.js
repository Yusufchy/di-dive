/**
 * DI Dive — Progressive Tool Discovery, Deferred Schema Loading & Prompt-Cache Prefix Guard
 * (`src/harness-tool-search.js`, v0.10.0 Multi-Model Collaboration Harness).
 *
 * Zero external runtime dependencies — pure Node.js (>= 18).
 *
 * Capabilities:
 *   1. Immutable prompt-cache-safe core tool prefix (`CORE_TOOL_NAMES` / `getCoreToolNames()`).
 *   2. Trilingual (English / Bengali / Banglish) zero-regex-DoS search & scoring index over all DI Dive tools
 *      with risk tier, readOnly/mutating classification, category tags, and exact schema token costs.
 *   3. Deferred schema loading (`searchTools` with `includeSchema: false` compact summaries vs `true` full JSON)
 *      plus exact `estimatedTokensSaved` vs full catalog dump.
 *   4. Compact catalog builder (`buildCompactToolCatalog`) with append-only deferred hydration & SHA-256 prefix hash.
 *   5. Prompt-cache prefix invariance verifier (`checkPrefixStability`) catching reorders, removals, insertions,
 *      duplicates, and mid-session schema/description/annotation mutations.
 *   6. Canonical MCP 2025-11-25 schema object for `desktop_tool_search` (`getToolSearchDefinition()`).
 */

'use strict';

const crypto = require('node:crypto');

const MAX_QUERY_LENGTH = 512;
const MAX_QUERY_TOKENS = 32;
const DEFAULT_MAX_RESULTS = 6;
const MAX_RESULTS_LIMIT = 50;
const MAX_TOOL_NAMES_LOOKUP = 50;

/**
 * Common low-signal particles & generic helper words across English, Bengali, and Banglish.
 * Prevents filler words like "koro", "nao", "করো", "desktop" from polluting search hits when
 * meaningful intent tokens are present in the query.
 */
const LOW_SIGNAL_TOKENS = Object.freeze(new Set([
  'desktop', 'the', 'a', 'an', 'to', 'for', 'of', 'in', 'on', 'at', 'by', 'with',
  'is', 'are', 'be', 'or', 'and', 'from', 'that', 'this', 'it', 'as', 'if', 'no', 'not', 'such',
  'my', 'me', 'i', 'please', 'pls', 'can', 'you', 'want', 'need', 'do', 'make',
  'koro', 'korun', 'karo', 'nao', 'nin', 'dao', 'din', 'dekho', 'dekhao', 'e', 'er', 'theke', 'diye',
  'করো', 'করুন', 'নাও', 'নিন', 'দাও', 'দিন', 'দেখো', 'দেখাও', 'থেকে', 'দিয়ে', 'দিয়ে', 'এর', 'এ'
]));

/**
 * Immutable prompt-cache-safe core tool prefix.
 * Order and declarations MUST NEVER mutate mid-session; deferred tools are strictly append-only after this prefix.
 */
const CORE_TOOL_NAMES = Object.freeze([
  'desktop_status',
  'desktop_tool_search',
  'desktop_ui_tree',
  'desktop_click',
  'desktop_smart_paste',
  'desktop_browser_handoff',
  'desktop_safety'
]);

const CORE_TOOL_SET = Object.freeze(new Set(CORE_TOOL_NAMES));

const TOOL_CATEGORIES = Object.freeze([
  'core',
  'discovery',
  'system',
  'windows',
  'uia',
  'input',
  'vision',
  'clipboard',
  'audio',
  'workflow',
  'federation',
  'safety',
  'files'
]);

const CATEGORY_ALIASES = Object.freeze({
  all: 'all',
  core: 'core',
  discovery: 'discovery',
  discover: 'discovery',
  search: 'discovery',
  meta: 'discovery',
  catalog: 'discovery',
  system: 'system',
  sys: 'system',
  os: 'system',
  apps: 'system',
  app: 'system',
  files: 'files',
  file: 'files',
  windows: 'windows',
  window: 'windows',
  win: 'windows',
  uia: 'uia',
  accessibility: 'uia',
  elements: 'uia',
  element: 'uia',
  perception: 'perception',
  input: 'input',
  mouse: 'input',
  pointer: 'input',
  keyboard: 'input',
  text: 'input',
  typing: 'input',
  vision: 'vision',
  visual: 'vision',
  capture: 'vision',
  screenshot: 'vision',
  screen: 'vision',
  ocr: 'vision',
  overlay: 'vision',
  annotate: 'vision',
  clipboard: 'clipboard',
  clip: 'clipboard',
  copy: 'clipboard',
  paste: 'clipboard',
  audio: 'audio',
  sound: 'audio',
  voice: 'audio',
  wasapi: 'audio',
  workflow: 'workflow',
  batch: 'workflow',
  macro: 'workflow',
  wait: 'workflow',
  automation: 'workflow',
  federation: 'federation',
  browser: 'federation',
  chrome: 'federation',
  cdp: 'federation',
  web: 'federation',
  safety: 'safety',
  security: 'safety',
  guard: 'safety',
  confirm: 'safety'
});

/**
 * Curated trilingual (English / Bengali / Banglish) metadata for all 28 DI Dive MCP tools.
 * Categories, risk tiers, keywords, and synonyms power deterministic zero-ReDoS discovery.
 */
const TOOL_METADATA = Object.freeze({
  desktop_status: Object.freeze({
    category: 'system',
    categories: Object.freeze(['system', 'core', 'federation', 'safety']),
    riskTier: 'tier_a',
    shortSummary: 'Live DI Dive health, pause/kill-switch, autonomy mode, active window, telemetry & Chrome hub status.',
    keywords: Object.freeze([
      'status', 'health', 'telemetry', 'autonomy', 'mode', 'pause', 'kill', 'foreground',
      'screen', 'dimensions', 'dpi', 'dock', 'hosts', 'chrome', 'companion', 'diagnostics', 'doctor', 'state'
    ]),
    synonyms: Object.freeze([
      'check status', 'health check', 'hub status', 'system status', 'is di dive running', 'active window info',
      'স্ট্যাটাস', 'স্ট্যাটাস দেখো', 'অবস্থা', 'অবস্থা দেখো', 'স্বাস্থ্য', 'চালু আছে কিনা', 'সিস্টেম স্ট্যাটাস', 'ডাইভ স্ট্যাটাস',
      'status dekho', 'status check', 'obostha', 'obostha dekho', 'chalu ache', 'running ache', 'health dekho'
    ])
  }),
  desktop_tool_search: Object.freeze({
    category: 'discovery',
    categories: Object.freeze(['discovery', 'core', 'system']),
    riskTier: 'tier_a',
    shortSummary: 'Search DI Dive tools by EN/BN/Banglish intent or category and load deferred JSON schemas on demand.',
    keywords: Object.freeze([
      'tool', 'tools', 'search', 'discover', 'discovery', 'catalog', 'schema', 'deferred',
      'progressive', 'find', 'list', 'lookup', 'tokens', 'compact', 'capabilities', 'help'
    ]),
    synonyms: Object.freeze([
      'find tool', 'search tools', 'discover tools', 'list tools', 'load schema', 'deferred schema', 'available tools',
      'টুল খোঁজো', 'টুল খুঁজুন', 'টুল সার্চ', 'টুল তালিকা', 'কি কি টুল আছে', 'স্কিমা লোড', 'টুল দেখাও',
      'tool khojo', 'tool khujo', 'tool search koro', 'ki ki tool ache', 'tool list dekhao', 'schema load koro'
    ])
  }),
  desktop_list_windows: Object.freeze({
    category: 'windows',
    categories: Object.freeze(['windows', 'system', 'perception']),
    riskTier: 'tier_a',
    shortSummary: 'List all visible top-level Windows desktop windows with hwnd, title, processName, bounds & safety flags.',
    keywords: Object.freeze([
      'list', 'windows', 'window', 'enumerate', 'visible', 'hwnd', 'title', 'process',
      'pid', 'bounds', 'minimized', 'maximized', 'open', 'apps', 'tasks', 'running'
    ]),
    synonyms: Object.freeze([
      'list windows', 'open windows', 'running apps', 'show windows', 'find window', 'what is open',
      'উইন্ডো তালিকা', 'সব উইন্ডো', 'সব উইন্ডো দেখাও', 'কোন অ্যাপ খোলা', 'খোলা উইন্ডো', 'উইন্ডো লিস্ট',
      'window list', 'sob window dekhao', 'kon app khola', 'khola window', 'running window dekho', 'window dekhao'
    ])
  }),
  desktop_focus_window: Object.freeze({
    category: 'windows',
    categories: Object.freeze(['windows', 'system']),
    riskTier: 'tier_c',
    shortSummary: 'Focus, restore, maximize, minimize, snap (left/right/center), or close a top-level window.',
    keywords: Object.freeze([
      'focus', 'window', 'activate', 'bring', 'front', 'restore', 'maximize', 'minimize',
      'snap', 'snap_left', 'snap_right', 'center', 'close', 'switch', 'hwnd', 'arrange'
    ]),
    synonyms: Object.freeze([
      'switch window', 'bring to front', 'focus app', 'maximize window', 'minimize window', 'close window', 'snap window',
      'উইন্ডো ফোকাস', 'সামনে আনো', 'উইন্ডো বড় করো', 'বড় করো', 'ছোট করো', 'ম্যাক্সিমাইজ', 'মিনিমাইজ', 'উইন্ডো বন্ধ করো', 'উইন্ডো স্ন্যাপ',
      'window focus koro', 'samne ano', 'boro koro', 'choto koro', 'window bondho koro', 'window bandho koro', 'bandho', 'bondho', 'window close koro', 'switch koro'
    ])
  }),
  desktop_launch_app: Object.freeze({
    category: 'system',
    categories: Object.freeze(['system', 'windows']),
    riskTier: 'tier_c',
    shortSummary: 'Safely launch a Windows app, executable, URL, or document via ShellExecute with security screening.',
    keywords: Object.freeze([
      'launch', 'open', 'start', 'run', 'execute', 'app', 'application', 'program',
      'executable', 'exe', 'notepad', 'calc', 'calculator', 'shellexecute', 'url', 'document'
    ]),
    synonyms: Object.freeze([
      'open app', 'start program', 'launch application', 'run executable', 'open notepad', 'open calculator',
      'খোলো', 'খুলুন', 'অ্যাপ খোলো', 'অ্যাপ খুলুন', 'অ্যাপ চালু করো', 'প্রোগ্রাম ওপেন', 'চালু করো', 'লঞ্চ করো', 'নোটপ্যাড খোলো', 'ক্যালকুলেটর খোলো',
      'kholo', 'app kholo', 'app khulo', 'app open koro', 'chalu koro', 'program launch koro', 'notepad kholo', 'open koro'
    ])
  }),
  desktop_ui_tree: Object.freeze({
    category: 'uia',
    categories: Object.freeze(['uia', 'core', 'perception']),
    riskTier: 'tier_a',
    shortSummary: 'Read the DPI-accurate Windows UI Automation (UIA) semantic tree with short refs (u_1, u_2, ...).',
    keywords: Object.freeze([
      'ui', 'uia', 'tree', 'automation', 'accessibility', 'semantic', 'dom', 'controls',
      'elements', 'refs', 'inspect', 'hierarchy', 'roles', 'bounds', 'structure', 'screen'
    ]),
    synonyms: Object.freeze([
      'inspect ui', 'ui tree', 'accessibility tree', 'read screen elements', 'get controls', 'uia snapshot',
      'ইউআই ট্রি', 'এলিমেন্ট দেখো', 'স্ক্রিনের বাটন দেখো', 'অ্যাক্সেসিবিলিটি ট্রি', 'কন্ট্রোল দেখো', 'উইন্ডো গঠন',
      'ui tree dekho', 'uia tree', 'element dekho', 'screen er button dekho', 'ui inspect koro', 'controls dekho'
    ])
  }),
  desktop_find_elements: Object.freeze({
    category: 'uia',
    categories: Object.freeze(['uia', 'perception']),
    riskTier: 'tier_a',
    shortSummary: 'Fast semantic search across the UIA tree by element name, value, role/ControlType, or automationId.',
    keywords: Object.freeze([
      'find', 'search', 'locate', 'elements', 'element', 'button', 'edit', 'input', 'textbox',
      'menuitem', 'checkbox', 'combobox', 'role', 'controltype', 'automationid', 'uia', 'query'
    ]),
    synonyms: Object.freeze([
      'find button', 'find input', 'locate control', 'search ui elements', 'find field', 'find textbox',
      'এলিমেন্ট খোঁজো', 'বাটন খোঁজো', 'ফিল্ড খোঁজো', 'ইনপুট খোঁজো', 'খুঁজে বের করো', 'কন্ট্রোল খুঁজুন',
      'element khojo', 'button khojo', 'field khujo', 'input khojo', 'khuje ber koro', 'button khuje dao'
    ])
  }),
  desktop_invoke: Object.freeze({
    category: 'uia',
    categories: Object.freeze(['uia', 'input']),
    riskTier: 'tier_b',
    shortSummary: 'Background-safe, zero-cursor UIA Invoke/Toggle/Selection/Expand activation by ref or name.',
    keywords: Object.freeze([
      'invoke', 'activate', 'press', 'trigger', 'toggle', 'select', 'expand', 'collapse',
      'button', 'checkbox', 'menuitem', 'background', 'zero-cursor', 'uia', 'ref', 'pattern'
    ]),
    synonyms: Object.freeze([
      'press button', 'background click', 'uia invoke', 'toggle checkbox', 'activate control', 'click without mouse',
      'বাটন চাপো', 'ইনভোক করো', 'সক্রিয় করো', 'টগল করো', 'সিলেক্ট করো', 'মাউস ছাড়া ক্লিক', 'ব্যাকগ্রাউন্ড ক্লিক',
      'button chapo', 'invoke koro', 'toggle koro', 'background e click', 'mouse chara click', 'activate koro'
    ])
  }),
  desktop_set_value: Object.freeze({
    category: 'uia',
    categories: Object.freeze(['uia', 'input']),
    riskTier: 'tier_b',
    shortSummary: 'Direct UIA ValuePattern Unicode text entry into an input control with optional Enter submit.',
    keywords: Object.freeze([
      'set', 'value', 'input', 'fill', 'field', 'textbox', 'edit', 'text', 'entry',
      'unicode', 'submit', 'enter', 'form', 'uia', 'valuepattern', 'ref'
    ]),
    synonyms: Object.freeze([
      'fill input', 'set text', 'enter value', 'fill form field', 'write to box', 'set textbox value',
      'মান বসাও', 'ইনপুট দাও', 'বক্সে লেখো', 'ফিল্ড পূরণ করো', 'ভ্যালু সেট করো', 'টেক্সট বসাও',
      'value boshao', 'box e lekho', 'input dao', 'text set koro', 'field fill koro', 'form puron koro'
    ])
  }),
  desktop_click: Object.freeze({
    category: 'input',
    categories: Object.freeze(['input', 'core']),
    riskTier: 'tier_b',
    shortSummary: 'Hit-tested, expectation-verified click on UIA ref, element name, screenshot pixel, or coordinate.',
    keywords: Object.freeze([
      'click', 'left', 'right', 'middle', 'double', 'doubleclick', 'triple', 'tap', 'press',
      'mouse', 'button', 'coordinate', 'pixel', 'captureid', 'dryrun', 'hittest', 'cdp', 'selector'
    ]),
    synonyms: Object.freeze([
      'mouse click', 'double click', 'right click', 'left click', 'click button', 'click coordinate', 'dry run probe',
      'ক্লিক', 'ক্লিক করো', 'চাপ দাও', 'ডাবল ক্লিক', 'রাইট ক্লিক', 'মাউস ক্লিক', 'বাম ক্লিক', 'ডান ক্লিক',
      'click koro', 'klikk', 'double click koro', 'right click koro', 'chap dao', 'mouse click koro'
    ])
  }),
  desktop_move: Object.freeze({
    category: 'input',
    categories: Object.freeze(['input']),
    riskTier: 'tier_b',
    shortSummary: 'Move the virtual or physical mouse pointer smoothly (minimum-jerk) to a ref or coordinate.',
    keywords: Object.freeze([
      'move', 'hover', 'cursor', 'pointer', 'mouse', 'glide', 'smooth', 'virtual', 'position', 'coordinate'
    ]),
    synonyms: Object.freeze([
      'move mouse', 'hover over', 'move cursor', 'move pointer', 'glide pointer', 'virtual pointer',
      'মাউস সরাও', 'কার্সার সরাও', 'কার্সার নাড়াও', 'পয়েন্টার মুভ করো', 'হোভার করো',
      'mouse sorao', 'cursor move koro', 'pointer nao', 'hover koro', 'mouse niye jao'
    ])
  }),
  desktop_drag: Object.freeze({
    category: 'input',
    categories: Object.freeze(['input']),
    riskTier: 'tier_b',
    shortSummary: 'Hit-tested straight-line click-and-drag between coordinates or live UIA refs.',
    keywords: Object.freeze([
      'drag', 'drop', 'drag-and-drop', 'slider', 'resize', 'reorder', 'move', 'from', 'to', 'mouse'
    ]),
    synonyms: Object.freeze([
      'drag and drop', 'move slider', 'drag element', 'reorder item', 'click and drag',
      'ড্র্যাগ', 'ড্র্যাগ করো', 'টেনে নাও', 'টেনে আনো', 'ড্র্যাগ এন্ড ড্রপ', 'স্লাইডার টানো',
      'drag koro', 'tene nao', 'tene ano', 'drag drop koro', 'slider tano'
    ])
  }),
  desktop_type: Object.freeze({
    category: 'input',
    categories: Object.freeze(['input']),
    riskTier: 'tier_b',
    shortSummary: 'Unicode-safe keyboard text typing via SendInput / CDP / UIA with optional clearFirst & Enter.',
    keywords: Object.freeze([
      'type', 'typing', 'write', 'text', 'keyboard', 'unicode', 'sendinput', 'enter', 'clear', 'insert'
    ]),
    synonyms: Object.freeze([
      'type text', 'write text', 'keyboard input', 'type message', 'enter text',
      'টাইপ', 'টাইপ করো', 'লেখো', 'লিখুন', 'কিবোর্ড দিয়ে লেখো', 'টেক্সট লেখো',
      'type koro', 'lekho', 'likho', 'keyboard diye lekho', 'text lekho'
    ])
  }),
  desktop_hotkey: Object.freeze({
    category: 'input',
    categories: Object.freeze(['input']),
    riskTier: 'tier_c',
    shortSummary: 'Send multi-key keyboard shortcut chords (Ctrl+C, Alt+Tab, Win+D) with high-risk chord gating.',
    keywords: Object.freeze([
      'hotkey', 'shortcut', 'chord', 'keys', 'key', 'keyboard', 'ctrl', 'alt', 'shift', 'win',
      'enter', 'escape', 'tab', 'copy', 'undo', 'redo', 'save', 'combo'
    ]),
    synonyms: Object.freeze([
      'keyboard shortcut', 'press keys', 'key combo', 'ctrl c', 'ctrl v', 'ctrl s', 'alt tab', 'alt f4', 'press enter',
      'শর্টকাট', 'হটকি', 'কিবোর্ড শর্টকাট', 'কি চাপো', 'কন্ট্রোল সি', 'অল্ট ট্যাব',
      'shortcut chapo', 'hotkey dao', 'key chord', 'ctrl s dao', 'alt tab dao', 'shortcut key'
    ])
  }),
  desktop_scroll: Object.freeze({
    category: 'input',
    categories: Object.freeze(['input']),
    riskTier: 'tier_a',
    shortSummary: 'Vertical or horizontal wheel scrolling via CDP, UIA ScrollPattern, Win32 WM_MOUSEWHEEL, or pointer.',
    keywords: Object.freeze([
      'scroll', 'wheel', 'up', 'down', 'left', 'right', 'horizontal', 'vertical', 'page', 'mousewheel'
    ]),
    synonyms: Object.freeze([
      'scroll down', 'scroll up', 'scroll page', 'horizontal scroll', 'mouse wheel',
      'স্ক্রল', 'স্ক্রল করো', 'নিচে নামো', 'নিচে যাও', 'উপরে ওঠো', 'উপরে যাও', 'পেজ স্ক্রল', 'চাকা ঘোরাও',
      'scroll koro', 'niche namo', 'niche jao', 'upore otho', 'upore jao', 'page scroll koro'
    ])
  }),
  desktop_screenshot: Object.freeze({
    category: 'vision',
    categories: Object.freeze(['vision', 'perception']),
    riskTier: 'tier_a',
    shortSummary: 'DPI-aware screen/window/region screenshot with captureId, 8x8 tile delta diff, zoom & SoM badges.',
    keywords: Object.freeze([
      'screenshot', 'capture', 'image', 'picture', 'screen', 'snapshot', 'crop', 'zoom',
      'delta', 'som', 'marks', 'png', 'jpeg', 'printwindow', 'background', 'visual'
    ]),
    synonyms: Object.freeze([
      'take screenshot', 'capture screen', 'screen capture', 'window screenshot', 'zoom crop', 'snap screen',
      'স্ক্রিনশট', 'স্ক্রিনশট নাও', 'স্ক্রিনশট নিন', 'ছবি', 'ছবি তোলো', 'পর্দার ছবি', 'স্ক্রিন ক্যাপচার', 'স্ক্রিনের ছবি',
      'screenshot nao', 'ss nao', 'chobi', 'screen er chobi', 'chobi tolo', 'screen capture koro', 'snap nao'
    ])
  }),
  desktop_vision_locate: Object.freeze({
    category: 'vision',
    categories: Object.freeze(['vision', 'perception']),
    riskTier: 'tier_a',
    shortSummary: 'Tier-2 Gemini vision grounding (Neon/Helium) to locate exact coordinates in non-UIA canvases/charts.',
    keywords: Object.freeze([
      'vision', 'locate', 'gemini', 'neon', 'helium', 'canvas', 'chart', 'game', 'visual',
      'grounding', 'coordinates', 'find', 'icon', 'image', 'pixel', 'ai'
    ]),
    synonyms: Object.freeze([
      'visual locate', 'find by vision', 'locate icon', 'canvas element', 'gemini vision', 'find on screen visually',
      'ভিশন', 'ছবি দেখে খোঁজো', 'চোখ দিয়ে খোঁজো', 'ক্যানভাস খোঁজো', 'জেমিনি ভিশন', 'আইকন খোঁজো',
      'vision diye khojo', 'chobi dekhe khojo', 'canvas khojo', 'gemini vision', 'icon khojo'
    ])
  }),
  desktop_annotate: Object.freeze({
    category: 'vision',
    categories: Object.freeze(['vision']),
    riskTier: 'tier_a',
    shortSummary: 'Draw click-through Skydive visual guidance overlays (rings, boxes, arrows, callouts, spotlights, banners).',
    keywords: Object.freeze([
      'annotate', 'overlay', 'highlight', 'ring', 'box', 'arrow', 'callout', 'spotlight',
      'banner', 'skydive', 'draw', 'guide', 'pin', 'shapes', 'clear', 'visual'
    ]),
    synonyms: Object.freeze([
      'highlight element', 'draw ring', 'show arrow', 'show banner', 'visual overlay', 'clear overlay', 'spotlight area',
      'অ্যানোটেট', 'দাগ দাও', 'হাইলাইট করো', 'তীর দেখাও', 'ওভারলে', 'ব্যানার দেখাও', 'রিং দেখাও', 'চিহ্নিত করো',
      'annotate koro', 'highlight koro', 'dag dao', 'ring dekhao', 'arrow dekhao', 'overlay dekhao', 'banner dao'
    ])
  }),
  desktop_clipboard: Object.freeze({
    category: 'clipboard',
    categories: Object.freeze(['clipboard', 'system']),
    riskTier: 'tier_b',
    shortSummary: 'Read (Spotlighting/IPI-screened) or write Windows Unicode clipboard text.',
    keywords: Object.freeze([
      'clipboard', 'copy', 'copied', 'paste', 'buffer', 'get', 'set', 'text', 'unicode', 'ipi', 'spotlight'
    ]),
    synonyms: Object.freeze([
      'read clipboard', 'get clipboard', 'set clipboard', 'copy to clipboard', 'copied text',
      'ক্লিপবোর্ড', 'ক্লিপবোর্ড পড়ো', 'কপি করা লেখা', 'ক্লিপবোর্ডে রাখো', 'ক্লিপবোর্ড দেখো',
      'clipboard poro', 'clipboard dekho', 'copy kora lekha', 'clipboard e rakho', 'clipboard set koro'
    ])
  }),
  desktop_wait_for: Object.freeze({
    category: 'workflow',
    categories: Object.freeze(['workflow', 'uia', 'perception']),
    riskTier: 'tier_a',
    shortSummary: 'Poll with bounded timeout until a window opens, a UIA element appears, or screen tiles change.',
    keywords: Object.freeze([
      'wait', 'poll', 'until', 'timeout', 'appear', 'window', 'element', 'change', 'visual', 'delay', 'sync'
    ]),
    synonyms: Object.freeze([
      'wait for window', 'wait for element', 'wait for change', 'poll screen', 'wait until ready',
      'অপেক্ষা করো', 'অপেক্ষা করুন', 'ওয়েট করো', 'আসা পর্যন্ত অপেক্ষা', 'পরিবর্তন দেখা', 'খোলা পর্যন্ত অপেক্ষা',
      'opekkha koro', 'wait koro', 'asha porjonto', 'change howa porjonto', 'ready howa porjonto'
    ])
  }),
  desktop_batch_actions: Object.freeze({
    category: 'workflow',
    categories: Object.freeze(['workflow', 'input']),
    riskTier: 'tier_c',
    shortSummary: 'Run an atomic multi-step desktop workflow chain with checkpoints, postconditions & pause abort.',
    keywords: Object.freeze([
      'batch', 'actions', 'macro', 'workflow', 'chain', 'sequence', 'steps', 'atomic',
      'multi-step', 'checkpoint', 'resume', 'verify', 'pipeline'
    ]),
    synonyms: Object.freeze([
      'run macro', 'multi step workflow', 'batch actions', 'chain steps', 'atomic workflow', 'resume checkpoint',
      'ব্যাচ', 'ম্যাক্রো', 'একসাথে অনেক কাজ', 'ধাপে ধাপে', 'চেইন', 'ওয়ার্কফ্লো', 'অটোমেশন চেইন',
      'batch koro', 'macro chalao', 'eksathe onek kaj', 'step by step', 'dhape dhape', 'workflow chalao'
    ])
  }),
  desktop_safety: Object.freeze({
    category: 'safety',
    categories: Object.freeze(['safety', 'core', 'system']),
    riskTier: 'tier_a',
    shortSummary: 'Control Break-Glass kill switch, pause/resume, autonomy/input/healing modes, Skydive dock & host pairing.',
    keywords: Object.freeze([
      'safety', 'kill', 'pause', 'resume', 'stop', 'emergency', 'autonomy', 'mode', 'read_only',
      'ask', 'auto', 'dock', 'host', 'connect', 'healing', 'pointer', 'child_session', 'security'
    ]),
    synonyms: Object.freeze([
      'kill switch', 'emergency stop', 'pause automation', 'resume automation', 'set autonomy mode', 'show dock', 'connect host',
      'সেফটি', 'নিরাপত্তা', 'থামাও', 'পজ করো', 'কিল সুইচ', 'জরুরি বন্ধ', 'রিজিউম', 'ডক দেখাও', 'অটোনমি মোড',
      'safety', 'thamao', 'pause koro', 'kill switch', 'nirapotta', 'resume koro', 'dock dekhao', 'stop koro'
    ])
  }),
  desktop_browser_handoff: Object.freeze({
    category: 'federation',
    categories: Object.freeze(['federation', 'core']),
    riskTier: 'tier_b',
    shortSummary: 'Tier-0 Chrome Federation: probe VionixAI Chrome hubs (:17380-:17410) or proxy chrome_* CDP/WebMCP tools.',
    keywords: Object.freeze([
      'browser', 'chrome', 'handoff', 'federation', 'cdp', 'webmcp', 'tab', 'tabs', 'dom',
      'web', 'url', 'website', 'extension', 'proxy', 'vionixai', 'telemetry', 'page'
    ]),
    synonyms: Object.freeze([
      'chrome handoff', 'browser control', 'delegate to chrome', 'read webpage', 'chrome extension', 'web automation', 'cdp tool',
      'ব্রাউজার', 'ক্রোম', 'ওয়েব', 'ট্যাব', 'ক্রোম হ্যান্ডঅফ', 'ওয়েবপেজ', 'সিডিপি', 'ক্রোম টুল',
      'browser handoff', 'chrome e jao', 'chrome tab', 'web page', 'browser control', 'chrome extension'
    ])
  }),
  desktop_smart_paste: Object.freeze({
    category: 'clipboard',
    categories: Object.freeze(['clipboard', 'input', 'core']),
    riskTier: 'tier_b',
    shortSummary: 'Atomic Unicode rich-editor paste (Facebook/WhatsApp/LinkedIn/Gmail/VS Code) with clipboard backup & restore.',
    keywords: Object.freeze([
      'smart', 'paste', 'unicode', 'bangla', 'bengali', 'emoji', 'multiline', 'facebook', 'lexical',
      'whatsapp', 'linkedin', 'gmail', 'vscode', 'editor', 'clipboard', 'restore', 'insert', 'text'
    ]),
    synonyms: Object.freeze([
      'smart paste', 'paste unicode', 'paste bengali', 'paste emoji', 'rich editor paste', 'preserve clipboard',
      'পেস্ট', 'স্মার্ট পেস্ট', 'বাংলা পেস্ট', 'লেখা পেস্ট করো', 'ফেসবুকে পেস্ট', 'হোয়াটসঅ্যাপে পেস্ট', 'ইউনিকোড পেস্ট',
      'paste koro', 'smart paste', 'bangla paste', 'unicode paste', 'facebook e paste', 'whatsapp e paste', 'lekha paste koro'
    ])
  }),
  desktop_select_file: Object.freeze({
    category: 'system',
    categories: Object.freeze(['system', 'files', 'windows', 'input']),
    riskTier: 'tier_b',
    shortSummary: 'Automate Win32 #32770 Open/Save file dialogs safely (blocks .ssh/.aws/.env/token/SAM paths).',
    keywords: Object.freeze([
      'select', 'file', 'files', 'dialog', 'open', 'save', 'upload', 'attach', 'browse', 'chooser',
      'picker', 'path', '32770', 'win32', 'explorer', 'attachment'
    ]),
    synonyms: Object.freeze([
      'file dialog', 'select file', 'file select', 'upload file', 'attach file', 'open file dialog', 'save as dialog', 'file picker',
      'ফাইল সিলেক্ট', 'ফাইল বাছো', 'ফাইল আপলোড', 'ফাইল অ্যাটাচ', 'ওপেন ফাইল', 'সেভ ফাইল', 'ফাইল ডায়ালগ',
      'file select koro', 'file bacho', 'file upload koro', 'file attach koro', 'open dialog', 'save dialog', 'file picker'
    ])
  }),
  desktop_capture_system_audio: Object.freeze({
    category: 'audio',
    categories: Object.freeze(['audio', 'system']),
    riskTier: 'tier_b',
    shortSummary: 'Opt-in bounded WASAPI loopback capture (1-60s) of Windows system playback audio.',
    keywords: Object.freeze([
      'audio', 'capture', 'system', 'sound', 'wasapi', 'loopback', 'record', 'recording',
      'wav', 'playback', 'speaker', 'meeting', 'listen', 'voice'
    ]),
    synonyms: Object.freeze([
      'record system audio', 'capture sound', 'wasapi loopback', 'record playback', 'capture desktop audio',
      'অডিও', 'সিস্টেম অডিও', 'সাউন্ড রেকর্ড', 'শব্দ ক্যাপচার', 'অডিও ক্যাপচার', 'স্পিকার রেকর্ড',
      'audio record koro', 'system audio', 'sound capture', 'shobdo record', 'wasapi record', 'audio nao'
    ])
  }),
  desktop_ocr_region: Object.freeze({
    category: 'vision',
    categories: Object.freeze(['vision', 'uia', 'perception']),
    riskTier: 'tier_a',
    shortSummary: 'Offline CPU-only Windows WinRT OCR extracting Spotlighting-framed text from a window or region.',
    keywords: Object.freeze([
      'ocr', 'read', 'text', 'extract', 'recognize', 'winrt', 'offline', 'region', 'image',
      'screen', 'scan', 'words', 'language', 'spotlight', 'pdf', 'photo'
    ]),
    synonyms: Object.freeze([
      'read text from screen', 'extract text', 'screen ocr', 'image to text', 'offline ocr', 'read region',
      'ওসিআর', 'ছবি থেকে লেখা পড়ো', 'টেক্সট এক্সট্র্যাক্ট', 'স্ক্রিনের লেখা পড়ো', 'লেখা পড়ো', 'অক্ষর পড়ো',
      'ocr koro', 'chobi theke lekha poro', 'screen lekha poro', 'text poro', 'text extract koro'
    ])
  }),
  desktop_request_confirm: Object.freeze({
    category: 'safety',
    categories: Object.freeze(['safety', 'system']),
    riskTier: 'tier_a',
    shortSummary: 'Show a non-bypassable physical-input-only native HUD modal for explicit human sign-off.',
    keywords: Object.freeze([
      'confirm', 'confirmation', 'approve', 'approval', 'consent', 'permission', 'human',
      'modal', 'dialog', 'prompt', 'verify', 'signoff', 'physical', 'safety', 'ask'
    ]),
    synonyms: Object.freeze([
      'ask user confirmation', 'request human approval', 'confirm dialog', 'permission prompt', 'human sign off',
      'কনফার্ম', 'অনুমতি চাও', 'নিশ্চিত করো', 'সম্মতি নাও', 'হিউম্যান কনফার্ম', 'অনুমোদন',
      'confirm nao', 'onumoti chao', 'nishchit koro', 'human approval', 'permission nao', 'ask confirm'
    ])
  })
});

// Lazy loaders prevent circular dependency issues if `src/tools.js` imports `getToolSearchDefinition` from this module.
function lazyLoadToolsCatalog() {
  try {
    const toolsMod = require('./tools');
    if (toolsMod && Array.isArray(toolsMod.TOOLS)) {
      return toolsMod.TOOLS;
    }
  } catch (_e) {
    // Fallback handled by caller
  }
  return [];
}

function lazyRedactSecrets(text) {
  let out = String(text || '');
  try {
    const sec = require('./security');
    if (sec && typeof sec.redactSecrets === 'function') {
      out = sec.redactSecrets(out);
    }
  } catch (_e) {
    // Fallback handled below
  }
  // Always apply supplementary scrubbers (PEM blocks/headers, AWS AKIA/ASIA, URL basic creds,
  // HTTP Basic/Bearer incl. "=" padding, Anthropic/OpenAI/Stripe/GitHub/Slack/Google tokens, inline secrets)
  return out
    .replace(/-----BEGIN\s+[A-Z0-9 _-]{0,40}PRIVATE KEY-----[\s\S]*?-----END\s+[A-Z0-9 _-]{0,40}PRIVATE KEY-----/gi, '[REDACTED]')
    .replace(/-----BEGIN\s+[A-Z0-9 _-]{0,40}PRIVATE KEY-----[^\r\n]{0,2048}/gi, '[REDACTED]')
    .replace(/(\b[a-z][a-z0-9+.-]{1,15}:\/\/)([^\s/@"'<>\\]{1,128}:[^\s/@"'<>\\]{1,256})@/gi, '$1[REDACTED]@')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+[A-Za-z0-9+/=_-]{8,}/gi, 'Basic [REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_=-]{6,}/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, '[REDACTED]')
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]')
    .replace(/\b(?:sk-ant|sk-proj|sk_live|sk_test|pk_live|pk_test|rk_live|rk_test|sk|pk|rk|ghp|gho|ghu|ghs|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{10,}/g, '[REDACTED]')
    .replace(/\b((?:api[_-]?key|access[_-]?token|auth[_-]?token|secret[_-]?key|private[_-]?key|password|passwd|token)\s*[:=]\s*)["']?[^\s,;'"&]{6,}["']?/gi, '$1[REDACTED]');
}

/**
 * Redacts secrets BEFORE lowercasing so case-sensitive token detectors (`AIza...`, `eyJ...`, `AKIA...`)
 * always match, then normalizes whitespace/control chars while preserving exact `[REDACTED]` markers.
 */
function redactAndNormalizeText(raw, maxLen = MAX_QUERY_LENGTH) {
  if (typeof raw !== 'string') return '';
  const bounded = raw.length > maxLen * 4 ? raw.slice(0, maxLen * 4) : raw;
  const redacted = lazyRedactSecrets(bounded);
  return normalizeSearchText(redacted)
    .replace(/\[redacted\]/g, '[REDACTED]')
    .slice(0, maxLen);
}

function deepCloneJson(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneJson(item));
  }
  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = deepCloneJson(value[key]);
  }
  return out;
}

function safeJsonStringify(value) {
  const seen = new WeakSet();
  return JSON.stringify(value, (_k, v) => {
    if (typeof v === 'bigint') return v.toString();
    if (v && typeof v === 'object') {
      if (seen.has(v)) return '[Circular]';
      seen.add(v);
    }
    return v;
  });
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

/**
 * Deterministic UTF-8 byte-based token estimator (~4 UTF-8 bytes per token).
 * Accurate for both ASCII JSON schemas and multi-byte Bengali Unicode strings.
 */
function estimateTokens(value) {
  if (value === null || value === undefined) return 0;
  let text;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = safeJsonStringify(value);
    } catch (_e) {
      text = String(value);
    }
  }
  if (!text) return 0;
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 4);
}

/**
 * Returns the immutable prompt-cache-safe core tool prefix.
 */
function getCoreToolNames() {
  return Object.freeze([...CORE_TOOL_NAMES]);
}

/**
 * Returns the canonical MCP 2025-11-25 schema object for `desktop_tool_search`.
 * Ready for `src/tools.js` registration (`readOnlyHint: true`, `idempotentHint: true`, `additionalProperties: false`).
 */
function getToolSearchDefinition() {
  return deepCloneJson({
    name: 'desktop_tool_search',
    description:
      'Progressive tool discovery and deferred schema loader for DI Dive. Search all desktop_* tools using English, Bengali (বাংলা), or Banglish queries, category filters, or readOnlyOnly mode; returns compact summaries by default or hydrates full MCP inputSchema JSON on demand while reporting exact token savings.',
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Natural-language search query in English, Bengali (বাংলা), or Banglish (e.g. "screenshot", "স্ক্রিনশট", "file select koro", "ocr", "clipboard").'
        },
        category: {
          type: 'string',
          description:
            'Optional category filter (e.g. "core", "discovery", "system", "windows", "uia", "input", "vision", "clipboard", "audio", "workflow", "federation", "safety", or aliases like "browser", "mouse", "ocr").'
        },
        readOnlyOnly: {
          type: 'boolean',
          description: 'When true, return only read-only non-mutating tools (default false).'
        },
        maxResults: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_RESULTS_LIMIT,
          description: `Maximum number of matching tools to return (1-${MAX_RESULTS_LIMIT}, default ${DEFAULT_MAX_RESULTS}).`
        },
        includeSchema: {
          type: 'boolean',
          description:
            'When true, include full deferred MCP inputSchema JSON for matched tools; when false (default), return compact parameter summaries for maximum token savings.'
        },
        toolNames: {
          type: 'array',
          maxItems: MAX_TOOL_NAMES_LOOKUP,
          items: { type: 'string' },
          description: 'Optional list of exact tool names to fetch directly for deferred schema hydration.'
        }
      },
      additionalProperties: false
    }
  });
}

/**
 * Unicode-aware normalizer for English, Bengali (`\u0980-\u09FF`), and Banglish text.
 * Uses pure linear scans (zero user-supplied RegExp) to guarantee ReDoS immunity.
 */
function normalizeSearchText(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\uFEFF]/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeText(raw, maxTokens = 256) {
  const clean = normalizeSearchText(raw);
  if (!clean) return [];

  // Split camelCase before lowercasing? We keep both whole normalized chunks and camelCase splits.
  const rawString = String(raw || '')
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\uFEFF]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();

  // Extract ASCII alphanumeric and Bengali Unicode tokens (including Bengali combining signs/matras/hasanta).
  const matches = rawString.match(/[a-z0-9\u0980-\u09FF]+/g) || [];
  const out = [];
  const seen = new Set();
  for (const tok of matches) {
    if (!tok) continue;
    if (!seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
      if (out.length >= maxTokens) break;
    }
  }
  return out;
}

function normalizeCategory(rawCategory) {
  if (rawCategory === null || rawCategory === undefined) return '';
  const clean = redactAndNormalizeText(String(rawCategory), 128);
  if (!clean) return '';
  if (Object.prototype.hasOwnProperty.call(CATEGORY_ALIASES, clean)) {
    return CATEGORY_ALIASES[clean];
  }
  return clean;
}

function inferRiskTier(tool, meta) {
  if (meta && meta.riskTier) return meta.riskTier;
  const annotations = tool && tool.annotations && typeof tool.annotations === 'object' ? tool.annotations : {};
  if (annotations.destructiveHint === true) return 'tier_c';
  if (annotations.readOnlyHint === true) return 'tier_a';
  return 'tier_b';
}

function inferCategories(tool, meta) {
  if (meta && Array.isArray(meta.categories) && meta.categories.length > 0) {
    return [...meta.categories];
  }
  const name = String(tool && tool.name ? tool.name : '').toLowerCase();
  const cats = new Set();
  if (CORE_TOOL_SET.has(name)) cats.add('core');
  if (name.includes('search')) cats.add('discovery');
  else if (name.includes('window')) cats.add('windows');
  else if (name.includes('ui_') || name.includes('element') || name.includes('invoke') || name.includes('set_value')) cats.add('uia');
  else if (name.includes('screenshot') || name.includes('vision') || name.includes('ocr') || name.includes('annotate')) cats.add('vision');
  else if (name.includes('clipboard') || name.includes('paste')) cats.add('clipboard');
  else if (name.includes('audio')) cats.add('audio');
  else if (name.includes('browser') || name.includes('chrome')) cats.add('federation');
  else if (name.includes('safety') || name.includes('confirm')) cats.add('safety');
  else if (name.includes('batch') || name.includes('wait')) cats.add('workflow');
  else if (name.includes('click') || name.includes('move') || name.includes('drag') || name.includes('type') || name.includes('hotkey') || name.includes('scroll')) cats.add('input');
  else cats.add('system');
  return Array.from(cats);
}

/**
 * Produces an ultra-compact schema summary for a tool without duplicating bloated JSON schema definitions.
 */
function summarizeToolSchema(tool) {
  const inputSchema = tool && tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema : {};
  const properties = inputSchema.properties && typeof inputSchema.properties === 'object' ? inputSchema.properties : {};
  const requiredSet = new Set(Array.isArray(inputSchema.required) ? inputSchema.required : []);
  const propKeys = Object.keys(properties);

  const requiredParams = [];
  const optionalParams = [];
  const paramTypes = {};

  for (const key of propKeys) {
    const spec = properties[key] && typeof properties[key] === 'object' ? properties[key] : {};
    let compactType = spec.type || 'any';
    if (Array.isArray(spec.enum) && spec.enum.length > 0 && spec.enum.length <= 6) {
      compactType = spec.enum.join('|');
    } else if (compactType === 'array' && spec.items && spec.items.type) {
      compactType = `${spec.items.type}[]`;
    }
    paramTypes[key] = compactType;
    if (requiredSet.has(key)) {
      requiredParams.push(key);
    } else {
      optionalParams.push(key);
    }
  }

  return {
    requiredParams,
    optionalParams,
    paramCount: propKeys.length,
    paramTypes
  };
}

function buildShortSummary(tool, meta) {
  if (meta && meta.shortSummary) return meta.shortSummary;
  const desc = String((tool && tool.description) || '').replace(/\s+/g, ' ').trim();
  if (!desc) return `DI Dive MCP tool ${tool && tool.name ? tool.name : ''}`.trim();
  const sentenceEnd = desc.indexOf('. ');
  if (sentenceEnd > 16 && sentenceEnd <= 150) {
    return desc.slice(0, sentenceEnd + 1);
  }
  return desc.length <= 150 ? desc : `${desc.slice(0, 147)}...`;
}

function resolveDefaultTools(includeSelf = true) {
  const baseTools = lazyLoadToolsCatalog();
  const out = [];
  const seen = new Set();

  for (const tool of baseTools) {
    if (!tool || typeof tool !== 'object' || typeof tool.name !== 'string' || !tool.name.trim()) continue;
    const name = tool.name.trim();
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(tool);
  }

  if (includeSelf && !seen.has('desktop_tool_search')) {
    out.push(getToolSearchDefinition());
  }
  return out;
}

function extractCatalogArray(input) {
  if (Array.isArray(input)) {
    return input;
  }
  if (input && typeof input === 'object') {
    if (Array.isArray(input.catalog)) return input.catalog;
    if (Array.isArray(input.tools)) return input.tools;
    if (Array.isArray(input.coreTools)) return input.coreTools;
  }
  return null;
}

function diffTopLevelToolFields(prevTool, nextTool) {
  const keys = new Set([
    ...Object.keys(prevTool && typeof prevTool === 'object' ? prevTool : {}),
    ...Object.keys(nextTool && typeof nextTool === 'object' ? nextTool : {})
  ]);
  const changed = [];
  for (const key of keys) {
    if (safeJsonStringify(prevTool?.[key]) !== safeJsonStringify(nextTool?.[key])) {
      changed.push(key);
    }
  }
  return changed.sort();
}

/**
 * Verifies append-only prompt-cache prefix invariance between `prevCatalog` and `nextCatalog`.
 * Guarantees earlier tool declarations are NEVER removed, reordered, shifted by prepending,
 * duplicated, or mutated mid-session.
 */
function checkPrefixStability(prevCatalog, nextCatalog, options = {}) {
  const prev = extractCatalogArray(prevCatalog);
  const next = extractCatalogArray(nextCatalog);

  if (!prev || !next) {
    const invalidViolations = [
      {
        code: 'INVALID_CATALOG',
        index: -1,
        toolName: null,
        message: 'Both prevCatalog and nextCatalog must be arrays of MCP tool definitions (or compact catalog objects).'
      }
    ];
    return {
      stable: false,
      cachePreserved: false,
      appendOnly: false,
      prevCount: prev ? prev.length : 0,
      nextCount: next ? next.length : 0,
      preservedPrefixLength: 0,
      prefixLength: 0,
      appendedTools: [],
      appendedCount: 0,
      prevPrefixHash: null,
      nextPrefixHash: null,
      violations: invalidViolations,
      mutations: invalidViolations
    };
  }

  const violations = [];
  const prevSerialized = [];
  const prevNames = [];
  const prevSeen = new Set();

  for (let i = 0; i < prev.length; i++) {
    const t = prev[i];
    if (!t || typeof t !== 'object' || typeof t.name !== 'string' || !t.name.trim()) {
      violations.push({
        code: 'INVALID_TOOL_ENTRY',
        index: i,
        toolName: null,
        message: `Invalid tool declaration in prevCatalog at index ${i}.`
      });
      prevSerialized.push('null');
      prevNames.push('');
      continue;
    }
    const name = t.name.trim();
    if (prevSeen.has(name)) {
      violations.push({
        code: 'DUPLICATE_TOOL_NAME',
        index: i,
        toolName: name,
        message: `Duplicate tool "${name}" detected in prevCatalog at index ${i}.`
      });
    }
    prevSeen.add(name);
    prevNames.push(name);
    prevSerialized.push(safeJsonStringify(t));
  }

  const nextSerialized = [];
  const nextNames = [];
  const nextIndexByName = new Map();

  for (let i = 0; i < next.length; i++) {
    const t = next[i];
    if (!t || typeof t !== 'object' || typeof t.name !== 'string' || !t.name.trim()) {
      violations.push({
        code: 'INVALID_TOOL_ENTRY',
        index: i,
        toolName: null,
        message: `Invalid tool declaration in nextCatalog at index ${i}.`
      });
      nextSerialized.push('null');
      nextNames.push('');
      continue;
    }
    const name = t.name.trim();
    if (nextIndexByName.has(name)) {
      violations.push({
        code: 'DUPLICATE_TOOL_NAME',
        index: i,
        toolName: name,
        message: `Duplicate tool "${name}" detected in nextCatalog at index ${i}.`
      });
    } else {
      nextIndexByName.set(name, i);
    }
    nextNames.push(name);
    nextSerialized.push(safeJsonStringify(t));
  }

  if (next.length < prev.length) {
    for (let i = next.length; i < prev.length; i++) {
      if (prevNames[i] && !nextIndexByName.has(prevNames[i])) {
        violations.push({
          code: 'TOOL_REMOVED',
          index: i,
          toolName: prevNames[i],
          message: `Tool "${prevNames[i]}" from prefix index ${i} was removed in nextCatalog.`
        });
      }
    }
  }

  let preservedPrefixLength = 0;
  let prefixIntactSoFar = true;
  const compareLen = Math.min(prev.length, next.length);

  for (let i = 0; i < compareLen; i++) {
    const prevName = prevNames[i];
    const nextName = nextNames[i];
    if (prevName === nextName && prevSerialized[i] === nextSerialized[i]) {
      if (prefixIntactSoFar) preservedPrefixLength += 1;
      continue;
    }
    prefixIntactSoFar = false;

    if (prevName !== nextName) {
      if (prevName && !nextIndexByName.has(prevName)) {
        violations.push({
          code: 'TOOL_REMOVED',
          index: i,
          toolName: prevName,
          message: `Tool "${prevName}" at prefix index ${i} was removed (replaced by "${nextName || 'invalid'}").`
        });
      } else if (nextName && !prevSeen.has(nextName)) {
        violations.push({
          code: 'TOOL_INSERTED_BEFORE_PREFIX',
          index: i,
          toolName: nextName,
          message: `New tool "${nextName}" was inserted at index ${i} inside the existing prefix instead of appended at the end.`
        });
      } else {
        violations.push({
          code: 'TOOL_REORDERED',
          index: i,
          toolName: prevName,
          message: `Prefix order mutated at index ${i}: expected "${prevName}", found "${nextName}".`
        });
      }
    } else {
      const fields = diffTopLevelToolFields(prev[i], next[i]);
      violations.push({
        code: 'TOOL_DECLARATION_MUTATED',
        index: i,
        toolName: prevName,
        fields,
        message: `Tool "${prevName}" at prefix index ${i} mutated mid-session (changed fields: ${fields.join(', ') || 'schema'}).`
      });
    }
  }

  // Optional strict core-prefix check when requested explicitly
  const requiredCorePrefix = Array.isArray(options.coreToolNames)
    ? options.coreToolNames
    : options.enforceCorePrefix === true
      ? CORE_TOOL_NAMES
      : null;

  if (requiredCorePrefix && requiredCorePrefix.length > 0) {
    for (let i = 0; i < requiredCorePrefix.length; i++) {
      const expected = requiredCorePrefix[i];
      if (nextNames[i] !== expected) {
        violations.push({
          code: 'CORE_PREFIX_VIOLATION',
          index: i,
          toolName: expected,
          message: `Core prefix invariant violated at index ${i}: expected "${expected}", found "${nextNames[i] || '(missing)'}".`
        });
      }
    }
  }

  const prevPrefixHash = sha256Hex(`[${prevSerialized.join(',')}]`);
  const nextPrefixSlice = nextSerialized.slice(0, prev.length);
  const nextPrefixHash = next.length >= prev.length ? sha256Hex(`[${nextPrefixSlice.join(',')}]`) : null;

  const appendedTools = [];
  for (let i = prev.length; i < nextNames.length; i++) {
    if (nextNames[i]) appendedTools.push(nextNames[i]);
  }

  const stable = violations.length === 0;
  return {
    stable,
    cachePreserved: stable,
    appendOnly: stable,
    prevCount: prev.length,
    nextCount: next.length,
    preservedPrefixLength,
    prefixLength: preservedPrefixLength,
    appendedTools,
    appendedCount: appendedTools.length,
    prevPrefixHash,
    nextPrefixHash,
    violations,
    mutations: violations
  };
}

class ToolSearchIndex {
  /**
   * @param {Array<object>} [tools] Optional explicit MCP tool array; defaults to all DI Dive tools (+ desktop_tool_search).
   * @param {object} [options]
   * @param {boolean} [options.includeSelf=true] Include `desktop_tool_search` when using default catalog if not already present.
   * @param {string[]} [options.coreToolNames] Override immutable core prefix list (defaults to CORE_TOOL_NAMES).
   */
  constructor(tools, options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const hasExplicitTools = Array.isArray(tools);
    const includeSelf = opts.includeSelf !== false;
    const rawTools = hasExplicitTools ? tools : resolveDefaultTools(includeSelf);

    const coreList = Array.isArray(opts.coreToolNames) && opts.coreToolNames.length > 0
      ? Object.freeze(Array.from(new Set(opts.coreToolNames.map((n) => String(n || '').trim()).filter(Boolean))))
      : CORE_TOOL_NAMES;

    this._coreToolNames = coreList;
    this._coreToolSet = new Set(coreList);
    this._entries = [];
    this._byName = new Map();
    this._fullTools = [];

    // Telemetry counters (privacy-safe, secret-redacted)
    this._stats = {
      totalSearches: 0,
      totalDeferredHydrations: 0,
      cumulativeTokensSaved: 0,
      lastQuery: null,
      lastSearchAt: null
    };

    const seen = new Set();
    let order = 0;

    for (const rawTool of rawTools) {
      if (!rawTool || typeof rawTool !== 'object' || typeof rawTool.name !== 'string') continue;
      const name = rawTool.name.trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);

      const toolClone = deepCloneJson(rawTool);
      const meta = Object.prototype.hasOwnProperty.call(TOOL_METADATA, name) ? TOOL_METADATA[name] : null;
      const annotations = toolClone.annotations && typeof toolClone.annotations === 'object' ? toolClone.annotations : {};
      const readOnly = annotations.readOnlyHint === true;
      const destructive = annotations.destructiveHint === true;
      const riskTier = inferRiskTier(toolClone, meta);
      const categories = inferCategories(toolClone, meta);
      const primaryCategory = (meta && meta.category) || categories[0] || 'system';
      const isCore = this._coreToolSet.has(name);
      const schemaSummary = summarizeToolSchema(toolClone);
      const shortSummary = buildShortSummary(toolClone, meta);
      const estimatedSchemaTokens = estimateTokens(toolClone);

      const shortName = name.startsWith('desktop_') ? name.slice('desktop_'.length) : name;
      const nameTokens = new Set(tokenizeText(`${name} ${shortName}`));
      const categoryTokens = new Set(categories.map((c) => c.toLowerCase()));
      const keywordTokens = new Set(meta && Array.isArray(meta.keywords) ? meta.keywords.flatMap((k) => tokenizeText(k)) : []);
      const synonymPhrases = meta && Array.isArray(meta.synonyms)
        ? meta.synonyms.map((s) => normalizeSearchText(s)).filter(Boolean)
        : [];
      const synonymTokens = new Set(synonymPhrases.flatMap((s) => tokenizeText(s)));
      const paramTokens = new Set(
        [...schemaSummary.requiredParams, ...schemaSummary.optionalParams].flatMap((p) => tokenizeText(p))
      );
      const descriptionNorm = normalizeSearchText(toolClone.description || '');
      const descriptionTokens = new Set(tokenizeText(toolClone.description || ''));

      const compactEntry = {
        name,
        category: primaryCategory,
        categories,
        riskTier,
        readOnly,
        mutating: !readOnly,
        destructive,
        isCore,
        summary: shortSummary,
        requiredParams: schemaSummary.requiredParams,
        optionalParams: schemaSummary.optionalParams,
        paramCount: schemaSummary.paramCount,
        paramTypes: schemaSummary.paramTypes,
        estimatedSchemaTokens
      };
      const compactTokens = estimateTokens(compactEntry);

      const entry = {
        order: order++,
        name,
        shortName,
        tool: toolClone,
        category: primaryCategory,
        categories,
        riskTier,
        readOnly,
        mutating: !readOnly,
        destructive,
        isCore,
        summary: shortSummary,
        schemaSummary,
        estimatedSchemaTokens,
        compactTokens,
        nameTokens,
        categoryTokens,
        keywordTokens,
        synonymPhrases,
        synonymTokens,
        paramTokens,
        descriptionNorm,
        descriptionTokens
      };

      this._entries.push(entry);
      this._byName.set(name, entry);
      this._fullTools.push(toolClone);
    }

    this._fullCatalogTokens = estimateTokens(this._fullTools);
    this._baselineCompact = this.buildCompactCatalog();
  }

  get size() {
    return this._entries.length;
  }

  get fullCatalogTokens() {
    return this._fullCatalogTokens;
  }

  getCoreToolNames() {
    return Object.freeze([...this._coreToolNames]);
  }

  getTool(name) {
    const entry = this._byName.get(String(name || '').trim());
    return entry ? deepCloneJson(entry.tool) : null;
  }

  getToolSchema(name) {
    const entry = this._byName.get(String(name || '').trim());
    return entry ? deepCloneJson(entry.tool.inputSchema || {}) : null;
  }

  getToolSummary(name) {
    const entry = this._byName.get(String(name || '').trim());
    return entry ? this._formatCompactMatch(entry, 0, []) : null;
  }

  listCategories() {
    const counts = new Map();
    for (const entry of this._entries) {
      const cat = entry.category;
      const cur = counts.get(cat) || { category: cat, count: 0, estimatedSchemaTokens: 0, tools: [] };
      cur.count += 1;
      cur.estimatedSchemaTokens += entry.estimatedSchemaTokens;
      cur.tools.push(entry.name);
      counts.set(cat, cur);
    }
    return Array.from(counts.values()).sort((a, b) => a.category.localeCompare(b.category));
  }

  _formatCompactMatch(entry, score, matchedOn) {
    return {
      name: entry.name,
      score,
      category: entry.category,
      categories: [...entry.categories],
      riskTier: entry.riskTier,
      readOnly: entry.readOnly,
      mutating: entry.mutating,
      destructive: entry.destructive,
      isCore: entry.isCore,
      summary: entry.summary,
      requiredParams: [...entry.schemaSummary.requiredParams],
      optionalParams: [...entry.schemaSummary.optionalParams],
      paramCount: entry.schemaSummary.paramCount,
      paramTypes: { ...entry.schemaSummary.paramTypes },
      estimatedSchemaTokens: entry.estimatedSchemaTokens,
      compactTokens: entry.compactTokens,
      matchedOn: [...matchedOn]
    };
  }

  _formatFullMatch(entry, score, matchedOn) {
    const base = this._formatCompactMatch(entry, score, matchedOn);
    base.description = entry.tool.description;
    base.annotations = deepCloneJson(entry.tool.annotations || {});
    base.inputSchema = deepCloneJson(entry.tool.inputSchema || {});
    if (entry.tool._meta) {
      base._meta = deepCloneJson(entry.tool._meta);
    }
    return base;
  }

  _matchesCategory(entry, canonicalCategory) {
    if (!canonicalCategory || canonicalCategory === 'all') return true;
    if (canonicalCategory === 'core') return entry.isCore;
    if (entry.category === canonicalCategory) return true;
    return entry.categoryTokens.has(canonicalCategory);
  }

  _scoreEntry(entry, normQuery, queryTokens) {
    if (!normQuery) {
      return { score: entry.isCore ? 2 : 1, matchedOn: ['catalog'] };
    }

    let score = 0;
    const matchedOn = new Set();
    let strongPhraseHit = false;

    const meaningfulTokens = queryTokens.filter((t) => !LOW_SIGNAL_TOKENS.has(t));
    const hasMeaningfulTokens = meaningfulTokens.length > 0;

    // 1. Exact or prefix match on tool name
    if (normQuery === entry.name || normQuery === entry.shortName) {
      score += 120;
      strongPhraseHit = true;
      matchedOn.add('exact_name');
    } else if (
      (!hasMeaningfulTokens || normQuery !== 'desktop') &&
      (entry.name.startsWith(normQuery) || entry.shortName.startsWith(normQuery))
    ) {
      score += 65;
      strongPhraseHit = true;
      matchedOn.add('name_prefix');
    } else if (
      (!hasMeaningfulTokens || normQuery !== 'desktop') &&
      (entry.name.includes(normQuery) || entry.shortName.includes(normQuery))
    ) {
      score += 42;
      strongPhraseHit = true;
      matchedOn.add('name_substring');
    }

    // 2. Phrase match in trilingual synonyms (English / Bengali / Banglish)
    let bestPhraseBoost = 0;
    for (const phrase of entry.synonymPhrases) {
      if (phrase === normQuery) {
        bestPhraseBoost = Math.max(bestPhraseBoost, 70);
        strongPhraseHit = true;
        matchedOn.add('exact_synonym');
      } else if (normQuery.length >= 2 && !LOW_SIGNAL_TOKENS.has(normQuery) && phrase.includes(normQuery)) {
        bestPhraseBoost = Math.max(bestPhraseBoost, 38);
        strongPhraseHit = true;
        matchedOn.add('synonym_phrase');
      } else if (phrase.length >= 3 && !LOW_SIGNAL_TOKENS.has(phrase) && normQuery.includes(phrase)) {
        bestPhraseBoost = Math.max(bestPhraseBoost, 44);
        strongPhraseHit = true;
        matchedOn.add('synonym_contained');
      }
    }
    score += bestPhraseBoost;

    // 3. Substring phrase match in description
    if (normQuery.length >= 3 && !LOW_SIGNAL_TOKENS.has(normQuery) && entry.descriptionNorm.includes(normQuery)) {
      score += 24;
      strongPhraseHit = true;
      matchedOn.add('description_phrase');
    }

    // 4. Token-level scoring across all indexed facets
    let matchedMeaningfulCount = 0;
    let matchedTotalTokenCount = 0;

    for (const qTok of queryTokens) {
      const isLowSignal = LOW_SIGNAL_TOKENS.has(qTok);
      let rawTokenScore = 0;

      if (entry.nameTokens.has(qTok)) {
        rawTokenScore = Math.max(rawTokenScore, 28);
        if (!isLowSignal) matchedOn.add('name_token');
      } else if (qTok.length >= 3 && !isLowSignal) {
        for (const nt of entry.nameTokens) {
          if (!LOW_SIGNAL_TOKENS.has(nt) && (nt.startsWith(qTok) || (qTok.startsWith(nt) && nt.length >= 4))) {
            rawTokenScore = Math.max(rawTokenScore, 14);
            matchedOn.add('name_prefix');
            break;
          }
        }
      }

      if (!isLowSignal && entry.categoryTokens.has(qTok)) {
        rawTokenScore = Math.max(rawTokenScore, 22);
        matchedOn.add('category');
      } else if (!isLowSignal) {
        const aliasCat = Object.prototype.hasOwnProperty.call(CATEGORY_ALIASES, qTok)
          ? CATEGORY_ALIASES[qTok]
          : null;
        if (aliasCat && aliasCat !== 'all' && this._matchesCategory(entry, aliasCat)) {
          rawTokenScore = Math.max(rawTokenScore, 18);
          matchedOn.add('category_alias');
        }
      }

      if (entry.synonymTokens.has(qTok)) {
        rawTokenScore = Math.max(rawTokenScore, 25);
        if (!isLowSignal) matchedOn.add('synonym_token');
      } else if (qTok.length >= 3 && !isLowSignal) {
        for (const st of entry.synonymTokens) {
          if (!LOW_SIGNAL_TOKENS.has(st) && (st.startsWith(qTok) || (qTok.startsWith(st) && st.length >= 4))) {
            rawTokenScore = Math.max(rawTokenScore, 12);
            matchedOn.add('synonym_prefix');
            break;
          }
        }
      }

      if (entry.keywordTokens.has(qTok)) {
        rawTokenScore = Math.max(rawTokenScore, 20);
        if (!isLowSignal) matchedOn.add('keyword');
      } else if (qTok.length >= 3 && !isLowSignal) {
        for (const kt of entry.keywordTokens) {
          if (!LOW_SIGNAL_TOKENS.has(kt) && (kt.startsWith(qTok) || (qTok.startsWith(kt) && kt.length >= 4))) {
            rawTokenScore = Math.max(rawTokenScore, 10);
            matchedOn.add('keyword_prefix');
            break;
          }
        }
      }

      if (!isLowSignal && entry.paramTokens.has(qTok)) {
        rawTokenScore = Math.max(rawTokenScore, 15);
        matchedOn.add('parameter');
      }

      if (entry.descriptionTokens.has(qTok)) {
        rawTokenScore = Math.max(rawTokenScore, 8);
        if (!isLowSignal) matchedOn.add('description');
      }

      if (rawTokenScore > 0) {
        matchedTotalTokenCount += 1;
        if (isLowSignal && hasMeaningfulTokens) {
          score += Math.max(1, Math.round(rawTokenScore * 0.12));
        } else {
          if (!isLowSignal) matchedMeaningfulCount += 1;
          score += rawTokenScore;
        }
      }
    }

    // Reject pure filler matches when the query contains meaningful intent tokens that did not match
    if (hasMeaningfulTokens && matchedMeaningfulCount === 0 && !strongPhraseHit) {
      return { score: 0, matchedOn: [] };
    }

    // 5. Multi-token coverage boost so tools matching all meaningful words rank strictly higher
    const coverageDenominator = hasMeaningfulTokens ? meaningfulTokens.length : queryTokens.length;
    const coverageNumerator = hasMeaningfulTokens ? matchedMeaningfulCount : matchedTotalTokenCount;
    if (coverageDenominator > 1 && coverageNumerator > 0) {
      const coverage = coverageNumerator / coverageDenominator;
      score += Math.round(coverage * 24);
    }

    if (score > 0 && entry.isCore) {
      score += 1; // Gentle deterministic tie-breaker favoring core tools
    }

    return { score, matchedOn: Array.from(matchedOn) };
  }

  _invalidResult(error, rawParams = {}) {
    const savingsPercent = this._fullCatalogTokens > 0 ? 100 : 0;
    return {
      ok: false,
      error,
      query: typeof rawParams.query === 'string' ? redactAndNormalizeText(rawParams.query, MAX_QUERY_LENGTH) : '',
      category: typeof rawParams.category === 'string' ? (normalizeCategory(rawParams.category) || null) : null,
      readOnlyOnly: rawParams.readOnlyOnly === true,
      includeSchema: rawParams.includeSchema === true,
      maxResults: DEFAULT_MAX_RESULTS,
      totalIndexed: this._entries.length,
      totalCatalogTools: this._entries.length,
      totalMatched: 0,
      returnedCount: 0,
      fullCatalogTokens: this._fullCatalogTokens,
      returnedPayloadTokens: 0,
      returnedTokens: 0,
      estimatedTokensSaved: this._fullCatalogTokens,
      savingsPercent,
      savingsPct: savingsPercent,
      coreToolNames: this.getCoreToolNames(),
      warnings: [],
      matches: []
    };
  }

  /**
   * Search indexed DI Dive tools with EN/BN/Banglish matching, category/readOnly filtering,
   * deferred JSON schema loading, and exact token-savings calculation.
   */
  search(params = {}) {
    if (params !== undefined && params !== null && (typeof params !== 'object' || Array.isArray(params))) {
      return this._invalidResult('Invalid search parameters: expected a JSON object.');
    }

    const p = params || {};
    const warnings = [];

    // Validate parameter types strictly (fail-safe, zero accidental coercion bugs like Boolean("false") === true)
    if (p.query !== undefined && p.query !== null && typeof p.query !== 'string') {
      return this._invalidResult('Parameter "query" must be a string.', p);
    }
    if (p.category !== undefined && p.category !== null && typeof p.category !== 'string') {
      return this._invalidResult('Parameter "category" must be a string.', p);
    }
    if (p.readOnlyOnly !== undefined && p.readOnlyOnly !== null && typeof p.readOnlyOnly !== 'boolean') {
      return this._invalidResult('Parameter "readOnlyOnly" must be a boolean.', p);
    }
    if (p.includeSchema !== undefined && p.includeSchema !== null && typeof p.includeSchema !== 'boolean') {
      return this._invalidResult('Parameter "includeSchema" must be a boolean.', p);
    }
    if (p.toolNames !== undefined && p.toolNames !== null) {
      if (!Array.isArray(p.toolNames)) {
        return this._invalidResult('Parameter "toolNames" must be an array of strings.', p);
      }
      if (p.toolNames.some((n) => typeof n !== 'string')) {
        return this._invalidResult('Every item in "toolNames" must be a string.', p);
      }
    }

    let maxResults = DEFAULT_MAX_RESULTS;
    if (p.maxResults !== undefined && p.maxResults !== null) {
      if (typeof p.maxResults !== 'number' || !Number.isFinite(p.maxResults)) {
        return this._invalidResult('Parameter "maxResults" must be a finite integer.', p);
      }
      const floored = Math.floor(p.maxResults);
      if (floored < 1) {
        maxResults = 1;
        warnings.push('Clamped "maxResults" to minimum value 1.');
      } else if (floored > MAX_RESULTS_LIMIT) {
        maxResults = MAX_RESULTS_LIMIT;
        warnings.push(`Clamped "maxResults" to maximum value ${MAX_RESULTS_LIMIT}.`);
      } else {
        maxResults = floored;
      }
    }

    const rawQuery = p.query || '';
    if (rawQuery.length > MAX_QUERY_LENGTH) {
      warnings.push(`Truncated "query" to ${MAX_QUERY_LENGTH} characters.`);
    }
    // Redact BEFORE lowercasing & final truncation so case-sensitive secrets (AIza..., eyJ..., sk_live_..., Bearer ...) never leak
    const boundedRawQuery = rawQuery.length > MAX_QUERY_LENGTH * 4 ? rawQuery.slice(0, MAX_QUERY_LENGTH * 4) : rawQuery;
    const redactedRawQuery = lazyRedactSecrets(boundedRawQuery).slice(0, MAX_QUERY_LENGTH);
    const safeQuery = normalizeSearchText(redactedRawQuery)
      .replace(/\[redacted\]/g, '[REDACTED]')
      .slice(0, MAX_QUERY_LENGTH);
    const hasQuery = Boolean(safeQuery);
    const scoringRaw = redactedRawQuery
      .replace(/\b(?:Bearer|Basic)\s+\[REDACTED\]/gi, ' ')
      .replace(/\b[a-z][a-z0-9+.-]{1,15}:\/\/\[REDACTED\]@[^\s]*/gi, ' ')
      .replace(/\[REDACTED\]/g, ' ');
    const scoringQuery = normalizeSearchText(scoringRaw);
    const queryTokens = tokenizeText(scoringRaw, MAX_QUERY_TOKENS);

    const rawCategory = p.category || '';
    const canonicalCategory = normalizeCategory(rawCategory);
    const readOnlyOnly = p.readOnlyOnly === true;
    const includeSchema = p.includeSchema === true;

    let explicitToolNames = null;
    if (Array.isArray(p.toolNames) && p.toolNames.length > 0) {
      if (p.toolNames.length > MAX_TOOL_NAMES_LOOKUP) {
        warnings.push(`Truncated "toolNames" lookup to first ${MAX_TOOL_NAMES_LOOKUP} items.`);
      }
      explicitToolNames = new Set(
        p.toolNames.slice(0, MAX_TOOL_NAMES_LOOKUP).map((n) => n.trim()).filter(Boolean)
      );
      if (p.maxResults === undefined || p.maxResults === null) {
        maxResults = Math.min(MAX_RESULTS_LIMIT, Math.max(DEFAULT_MAX_RESULTS, explicitToolNames.size));
      }
    }

    const scored = [];
    for (const entry of this._entries) {
      if (readOnlyOnly && !entry.readOnly) continue;
      if (canonicalCategory && !this._matchesCategory(entry, canonicalCategory)) continue;
      if (explicitToolNames && !explicitToolNames.has(entry.name)) continue;

      if (explicitToolNames && !hasQuery) {
        scored.push({ entry, score: 100, matchedOn: ['explicit_tool_name'] });
        continue;
      }

      if (hasQuery && !scoringQuery) {
        // Query contained only redacted secrets — never fall back to empty-query catalog dump
        continue;
      }

      const { score, matchedOn } = this._scoreEntry(entry, scoringQuery, queryTokens);
      if (hasQuery && score <= 0) continue;
      scored.push({ entry, score, matchedOn });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.entry.isCore !== b.entry.isCore) return a.entry.isCore ? -1 : 1;
      return a.entry.order - b.entry.order;
    });

    const totalMatched = scored.length;
    const top = scored.slice(0, maxResults);
    const matches = top.map(({ entry, score, matchedOn }) =>
      includeSchema
        ? this._formatFullMatch(entry, score, matchedOn)
        : this._formatCompactMatch(entry, score, matchedOn)
    );

    if (canonicalCategory && totalMatched === 0) {
      warnings.push(`No indexed tools matched category "${canonicalCategory}".`);
    }

    const returnedPayloadTokens = estimateTokens(matches);
    const estimatedTokensSaved = Math.max(0, this._fullCatalogTokens - returnedPayloadTokens);
    const savingsPercent = this._fullCatalogTokens > 0
      ? Number(((estimatedTokensSaved / this._fullCatalogTokens) * 100).toFixed(1))
      : 0;

    // Update privacy-safe telemetry counters (already redacted before lowercasing)
    this._stats.totalSearches += 1;
    if (includeSchema && matches.length > 0) {
      this._stats.totalDeferredHydrations += matches.length;
    }
    this._stats.cumulativeTokensSaved += estimatedTokensSaved;
    this._stats.lastQuery = safeQuery ? safeQuery.slice(0, 120) : null;
    this._stats.lastSearchAt = new Date().toISOString();

    return {
      ok: true,
      query: safeQuery,
      category: canonicalCategory || null,
      readOnlyOnly,
      includeSchema,
      maxResults,
      totalIndexed: this._entries.length,
      totalCatalogTools: this._entries.length,
      totalMatched,
      returnedCount: matches.length,
      fullCatalogTokens: this._fullCatalogTokens,
      returnedPayloadTokens,
      returnedTokens: returnedPayloadTokens,
      estimatedTokensSaved,
      savingsPercent,
      savingsPct: savingsPercent,
      coreToolNames: this.getCoreToolNames(),
      warnings,
      matches
    };
  }

  // Ergonomic alias matching standalone export name
  searchTools(params = {}) {
    return this.search(params);
  }

  /**
   * Builds a prompt-cache-safe progressive tool catalog:
   *   - `coreTools`: immutable core prefix in exact `CORE_TOOL_NAMES` order
   *   - `catalog`: `[...coreTools, ...hydratedTools]` strictly append-only
   *   - `deferredTools`: compact 1-line discovery summaries for all non-active tools
   */
  buildCompactCatalog(options = {}) {
    const opts = options && typeof options === 'object' ? options : {};
    const requestedHydrated = Array.isArray(opts.hydratedTools) ? opts.hydratedTools : [];
    const includeDeferredIndex = opts.includeDeferredIndex !== false;

    const coreTools = [];
    const activeNames = new Set();

    // 1. Immutable core prefix in exact fixed order
    for (const coreName of this._coreToolNames) {
      const entry = this._byName.get(coreName);
      if (!entry) continue;
      coreTools.push(deepCloneJson(entry.tool));
      activeNames.add(coreName);
    }

    // 2. Append-only hydrated tools strictly AFTER core prefix (deduplicated)
    const hydratedToolDefs = [];
    const hydratedNames = [];
    for (const rawName of requestedHydrated) {
      const name = String(rawName || '').trim();
      if (!name || activeNames.has(name)) continue;
      const entry = this._byName.get(name);
      if (!entry) continue;
      hydratedToolDefs.push(deepCloneJson(entry.tool));
      hydratedNames.push(name);
      activeNames.add(name);
    }

    const catalog = [...coreTools, ...hydratedToolDefs];

    // 3. Compact deferred index for all remaining tools
    const deferredTools = [];
    for (const entry of this._entries) {
      if (activeNames.has(entry.name)) continue;
      deferredTools.push({
        name: entry.name,
        category: entry.category,
        riskTier: entry.riskTier,
        readOnly: entry.readOnly,
        mutating: entry.mutating,
        summary: entry.summary,
        requiredParams: [...entry.schemaSummary.requiredParams],
        estimatedSchemaTokens: entry.estimatedSchemaTokens
      });
    }

    const coreCatalogTokens = estimateTokens(coreTools);
    const activeCatalogTokens = estimateTokens(catalog);
    const deferredIndexTokens = includeDeferredIndex ? estimateTokens(deferredTools) : 0;
    const compactCatalogTokens = activeCatalogTokens + deferredIndexTokens;
    const estimatedTokensSaved = Math.max(0, this._fullCatalogTokens - compactCatalogTokens);
    const savingsPercent = this._fullCatalogTokens > 0
      ? Number(((estimatedTokensSaved / this._fullCatalogTokens) * 100).toFixed(1))
      : 0;

    const prefixHash = sha256Hex(safeJsonStringify(coreTools));
    const catalogHash = sha256Hex(safeJsonStringify(catalog));

    return {
      coreToolNames: coreTools.map((t) => t.name),
      activeToolNames: catalog.map((t) => t.name),
      hydratedToolNames: hydratedNames,
      deferredToolNames: deferredTools.map((t) => t.name),
      coreTools,
      catalog,
      deferredTools: includeDeferredIndex ? deferredTools : [],
      prefixHash,
      catalogHash,
      stats: {
        totalTools: this._entries.length,
        coreToolCount: coreTools.length,
        hydratedToolCount: hydratedToolDefs.length,
        activeToolCount: catalog.length,
        deferredToolCount: deferredTools.length,
        fullCatalogTokens: this._fullCatalogTokens,
        coreCatalogTokens,
        activeCatalogTokens,
        deferredIndexTokens,
        compactCatalogTokens,
        estimatedTokensSaved,
        savingsPercent
      }
    };
  }

  /**
   * Append newly discovered deferred tools onto an existing active catalog without mutating
   * or reordering any prior prefix entry. Self-verifies invariance via `checkPrefixStability`.
   */
  appendHydratedTools(prevCatalog, toolNames = []) {
    const prev = extractCatalogArray(prevCatalog);
    if (!prev) {
      return {
        ok: false,
        error: 'prevCatalog must be an array of MCP tool definitions or a compact catalog object.',
        catalog: [],
        appended: [],
        stability: checkPrefixStability(prevCatalog, null)
      };
    }

    const next = prev.map((t) => deepCloneJson(t));
    const existing = new Set(next.map((t) => (t && typeof t.name === 'string' ? t.name.trim() : '')).filter(Boolean));
    const appended = [];
    const unknown = [];

    const namesList = Array.isArray(toolNames) ? toolNames : [toolNames];
    for (const rawName of namesList) {
      const name = String(rawName || '').trim();
      if (!name || existing.has(name)) continue;
      const entry = this._byName.get(name);
      if (!entry) {
        unknown.push(name);
        continue;
      }
      next.push(deepCloneJson(entry.tool));
      existing.add(name);
      appended.push(name);
    }

    const stability = checkPrefixStability(prev, next);
    return {
      ok: stability.stable,
      catalog: next,
      appended,
      unknown,
      stability
    };
  }

  getStats() {
    const base = this._baselineCompact.stats;
    return {
      totalTools: base.totalTools,
      coreToolCount: base.coreToolCount,
      deferredToolCount: base.deferredToolCount,
      fullCatalogTokens: base.fullCatalogTokens,
      coreCatalogTokens: base.coreCatalogTokens,
      compactCatalogTokens: base.compactCatalogTokens,
      baselineTokensSaved: base.estimatedTokensSaved,
      baselineSavingsPercent: base.savingsPercent,
      corePrefixHash: this._baselineCompact.prefixHash,
      totalSearches: this._stats.totalSearches,
      totalDeferredHydrations: this._stats.totalDeferredHydrations,
      cumulativeTokensSaved: this._stats.cumulativeTokensSaved,
      lastQuery: this._stats.lastQuery,
      lastSearchAt: this._stats.lastSearchAt,
      categories: this.listCategories().map((c) => c.category)
    };
  }

  getStatus() {
    return this.getStats();
  }
}

let _defaultIndex = null;
let _defaultSourceCount = -1;

function getDefaultToolSearchIndex() {
  const defaultTools = resolveDefaultTools(true);
  if (!_defaultIndex || _defaultSourceCount !== defaultTools.length) {
    _defaultIndex = new ToolSearchIndex(defaultTools);
    _defaultSourceCount = defaultTools.length;
  }
  return _defaultIndex;
}

/**
 * Functional helper for searching DI Dive tools without explicitly instantiating `ToolSearchIndex`.
 */
function searchTools(params = {}, toolsOrIndex = null) {
  if (toolsOrIndex instanceof ToolSearchIndex) {
    return toolsOrIndex.search(params);
  }
  if (Array.isArray(toolsOrIndex)) {
    return new ToolSearchIndex(toolsOrIndex).search(params);
  }
  return getDefaultToolSearchIndex().search(params);
}

/**
 * Functional helper for building a prompt-cache-safe compact tool catalog.
 * Accepts either `buildCompactToolCatalog(toolsArray, options)` or `buildCompactToolCatalog(options)`.
 */
function buildCompactToolCatalog(toolsOrOptions, maybeOptions) {
  if (Array.isArray(toolsOrOptions)) {
    return new ToolSearchIndex(toolsOrOptions).buildCompactCatalog(maybeOptions || {});
  }
  if (toolsOrOptions instanceof ToolSearchIndex) {
    return toolsOrOptions.buildCompactCatalog(maybeOptions || {});
  }
  return getDefaultToolSearchIndex().buildCompactCatalog(toolsOrOptions || {});
}

module.exports = {
  CORE_TOOL_NAMES,
  TOOL_CATEGORIES,
  CATEGORY_ALIASES,
  TOOL_METADATA,
  ToolSearchIndex,
  getCoreToolNames,
  getToolSearchDefinition,
  estimateTokens,
  summarizeToolSchema,
  searchTools,
  buildCompactToolCatalog,
  checkPrefixStability,
  getDefaultToolSearchIndex
};
