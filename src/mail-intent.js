'use strict';
// Local fast path for opening Gmail and preparing a message. Never sends mail.
function parseGmailIntent(raw, lang) {
  const t=String(raw||'').normalize('NFKC').trim(), bn=lang==='bn';
  const mail=/\b(?:gmail|e-?mail|inbox|mail)\b|জিমেইল|জি\s*মেইল|ই[\s-]*মেইল|ইনবক্স/u.test(t.toLowerCase());
  const action=/\b(?:open|launch|go|visit|access|show|check|write|compose|draft|send|reply|create|make|patha\w*|khul\w*|kor\w*)\b|খুল|খোল|ঢুক|যা[নও]|গিয়ে|গিয়ে|দেখ|চেক|লিখ|পাঠা|কর(?:তে|া|ু|ে|ো|বে)/iu.test(t);
  if(!mail || !action || /^(?:please\s+)?(?:stop|cancel|pause|abort)\b|^(?:বন্ধ|থাম|বাতিল)/iu.test(t)) return null;
  if (/\b(?:do not|don't|don’t|never|(?:pathab[eo]n?|pathao|pathais|send\s+korb[eo]n?|reply\s+dib[eo]n?|korb[eo]n?|korona)\s*na|(?:shudhu|sudhu)\s+draft)\b|(?:খুলবেন|পাঠাবেন|পাঠাবে|পাঠাইস|করবেন|করবে|করিস)\s+না/iu.test(t))return {defer:true};
  if (
    (/\b(?:notepad|calculator|calc|whatsapp|telegram|excel|word|powerpoint|settings|explorer|terminal|vscode|paint|youtube|calendar|slack)\b|নোটপ্যাড|ক্যালকুলেটর|হোয়াটসঅ্যাপ|হোয়াটসঅ্যাপ|টেলিগ্রাম|এক্সেল|ওয়ার্ড|ওয়ার্ড|পাওয়ারপয়েন্ট|সেটিংস|এক্সপ্লোরার|টার্মিনাল|ইউটিউব/iu.test(t)) &&
    (/\b(?:and|then|after\s+that|also)\b|[,;&]|তারপর|এরপর|এবং|আর|খুলে|ওপেন\s*করে|চালু\s*করে/iu.test(t))
  ) return {defer:true};
  // A requested test send has content intent; the full agent grounds the recipient and permission.
  if(/(?:\btest\s+e?mail\b|টেস্ট\s*(?:ই?মেইল|মেইল)|পরীক্ষামূলক\s*(?:ই?মেইল|মেইল))/iu.test(t)&&/(?:\bsend\b|পাঠা|পাঠি|পাঠান)/iu.test(t))return {defer:true};
  // Do not turn searches, reading, deleting, replying, calculations or content-based work into mere navigation.
  if(/\b(?:search|find|read|summarize|delete|remove|reply|forward|attach|download|calculate|compute|solve)\b|খুঁজ|সারাংশ|পড়|পড়|ডিলিট|মুছ|রিপ্লাই|ফরওয়ার্ড|অ্যাটাচ|হিসাব/iu.test(t)) return {defer:true};
  // Normalize only spelled separators adjoining address tokens; never invent missing characters.
  const addressText=t.replace(/([a-z0-9._%+\-])\s*(?:@|অ্যাট|এট(?:\s*দ্য\s*রেট)?|at(?:\s+the\s+rate)?)\s*(?=[a-z0-9])/giu,'$1@')
    .replace(/(@[a-z0-9-]+(?:\.[a-z0-9-]+)*)\s*(?:\.|ডট|dot)\s*(কম|com|org|net|edu|gov|io|bd|co)(?=\s|[.,!?।]|$)/giu,(_,a,b)=>a+'.'+(b==='কম'?'com':b.toLowerCase()));
  const emails=[...new Set(addressText.match(/\b[A-Z0-9][A-Z0-9._%+\-]*@[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?)+\b/gi)||[])];
  const compose= /\b(?:write|compose|draft|send|make|create|email\s+to)\b|লিখ|পাঠা|(?:ই[\s-]*মেইল|মেইল)\s*(?:কর|দে|দিন)/iu.test(t);
  // A complete subject/body or additional follow-up belongs in the full agent path.
  if(/\b(?:subject|body|message says|attach)\s*[:=]|\b(?:saying|with the message|with subject|about)\s+|বিষয়\s*[:=]|বিষয়\s*[:=]|বডি\s*[:=]|লিখবে যে|লিখবেন যে|লিখুন যে/iu.test(t)) return {defer:true};
  if(!compose && /\b(?:and then|then|after that)\b|তারপর|এরপর/u.test(t) && !/chrome|ক্রোম/u.test(t.toLowerCase()))return {defer:true};
  const address=emails.length===1?emails[0]:'';
  // An email fragment with no validated domain is not a recipient: ask instead.
  const addressAmbiguous=compose && (!address && /@|অ্যাট|এট\s*দ্য\s*রেট|\bat\s+gmail\b|ডট\s*কম/i.test(t) || emails.length>1);
  const url=compose&&!addressAmbiguous?'https://mail.google.com/mail/?view=cm&fs=1'+(address?'&to='+encodeURIComponent(address):''):'https://mail.google.com/mail/';
  const intent=compose&&!addressAmbiguous?'gmail_compose':'gmail_open';
  const reply=addressAmbiguous?(bn?'ইমেইলের ঠিকানাটি স্পষ্ট হয়নি। সঠিক ঠিকানাটি বলুন বা লিখুন।':'The recipient address is unclear. Please say or type the exact address.'):
    compose?(bn?(address?'প্রাপকের জন্য Gmail compose খুলছি। ইমেইলের বিষয় ও লেখা বলুন। এখনো পাঠানো হয়নি।':'Gmail compose খুলছি। প্রাপকের ঠিকানা, বিষয় ও লেখা বলুন।'):(address?'Opening Gmail compose for the recipient. Please provide the subject and message. Nothing sent.':'Opening Gmail compose. Please provide the recipient, subject and message.')):(bn?'Gmail খুলছি।':'Opening Gmail.');
  return {matched:true,intent,language:lang,summary:reply,replyText:reply,mailTarget:{compose:compose&&!addressAmbiguous,address,addressAmbiguous},steps:[
    {tool:'desktop_launch_app',params:{target:'chrome.exe',arguments:'"'+url+'"'},label:bn?'Chrome-এ Gmail খোলার অনুরোধ':'Opening Gmail in Chrome',target:'Google Chrome'},
    {tool:'desktop_wait_for',params:{windowTitle:'Gmail',processName:'chrome',timeoutMs:12000,intervalMs:250},label:bn?'Gmail উইন্ডো যাচাই':'Checking Gmail window',target:'Gmail',optional:true},
    {tool:'desktop_browser_handoff',params:{action:'call',toolName:'chrome_list_tabs',arguments:{includeViewport:false},timeoutMs:3500},label:bn?'সক্রিয় Gmail ট্যাব যাচাই':'Verifying active Gmail tab',target:'Gmail',optional:true}
  ]};
}
function assessGmailNavigation(steps, target) {
  const result=steps.find(s=>s.tool==='desktop_browser_handoff'&&s.ok)?.result;
  const data=result?.data?.result||result?.data;
  const active=data?.tabs?.find(t=>t.tabId===data.activeTabId && t.active);
  if(!active || !active.url) {const windowSeen=steps.some(s=>s.tool==='desktop_wait_for'&&s.result?.matched===true);return {verified:!target.compose&&windowSeen,windowSeen};}
  let url;try{url=new URL(active.url);}catch{return {verified:false};}
  if(url.origin!=='https://mail.google.com') return {verified:false,signIn:url.origin==='https://accounts.google.com'};
  const compose=(url.searchParams.get('view')==='cm'||url.searchParams.get('tf')==='cm')||/([?&#])compose=/.test(url.href);
  const requestedAddress=target.address;
  const addressVerified=!requestedAddress||url.searchParams.get('to')?.toLowerCase()===requestedAddress.toLowerCase();
  return {verified:!target.compose||compose&&addressVerified,tabId:active.tabId,canInspect:target.compose&&compose,windowSeen:true};
}
module.exports={parseGmailIntent,assessGmailNavigation};
