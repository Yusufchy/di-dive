# DI Dive 0.2.0 preview 1

Windows local copy based on 2f99ef3012adffe9bf2bb84a4d8d09a8179021e1. No host registration changes.
Run Start-Preview.cmd with Node 24 installed. The preview opens http://127.0.0.1:17429/hud and stores separate settings under %LOCALAPPDATA%\DI-Drive-Preview.
Keep the command window open. Use Stop before closing the preview. Press Ctrl+C in the preview terminal to exit. Do not run competing agents against the same desktop.

## বাংলা

Mic চাপুন। বলুন “নোট প্যাড খুলুন”। কাজের সময় প্রশ্ন শুনুন চালু করলে সমর্থিত ব্রাউজার আপনার প্রশ্ন শুনবে। ব্রাউজারের ভয়েস সেবা অডিও অনলাইনে পাঠাতে পারে।
“এখন কী করছেন?” অথবা “কতক্ষণ হলো?” বলুন। এই উত্তরগুলো পিসিতেই তৈরি হয়। অন্য প্রশ্নের জন্য Gemini সংযোগ দরকার। বাংলা কণ্ঠ না থাকলে লেখা পড়ুন।
“নির্দেশ বদলান, ক্যালকুলেটর খুলুন” বললে আগের কাজ বাতিলের অনুরোধ যাবে এবং নতুন নির্দেশ পাঠানো হবে। ইতোমধ্যে হওয়া কাজ ফিরবে না। জরুরি প্রয়োজনে দুবার Escape চাপুন।
Live view থেকে একটি উইন্ডো বাছুন। Snapshot ছবিটি পিসিতে থাকে। প্রশ্নের সঙ্গে Gemini-তে পাঠাতে আলাদা টিক দিতে হবে। গোপন তথ্য আছে এমন ছবি পাঠাবেন না।

## English

Select Mic and say “Open Notepad”. To listen during a task, enable Voice questions while working. This uses browser speech recognition and may send audio to the browser service.
Ask “What are you doing?” or “How long?” for local status. General answers need Gemini connectivity. Spoken replies require a matching installed speech voice.
Say “Change command, open calculator” while the question microphone is listening to cancel and replace a task. Completed effects remain. Double Escape is the emergency stop.
Use Live view to select a surface. Snapshot is local unless explicitly attached to a question. Never attach sensitive content.

## Boundaries

The preview provides local visual monitoring, change sampling and optional still-image questions. It does not stream continuous video into the model. UI Automation and browser actions can run without moving the physical pointer.
Direct model tasks have stricter limits than MCP clients. No signed installer, new cloud platform or external deployment is included. The original 22-tool interface remains intact.
