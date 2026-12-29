const {test}=require('node:test');
const assert=require('node:assert/strict');
const {classifyVoiceInput:c}=require('../src/voice-policy');

test('handsfree requires addressed, work-related speech',()=>{
 assert.equal(c('open notepad').accepted,false);
 assert.equal(c('open notepad').reason,'wake_required');
 assert.equal(c('DI Dive open notepad').accepted,true);
 assert.equal(c('DI Dive hello').accepted,false);
 assert.equal(c('DI Dive how are you').accepted,false);
 assert.equal(c('DI Dive open notepad',{confidence:.3}).accepted,false);
 assert.equal(c('DI Dive stop').accepted,true);
 assert.equal(c('stop').accepted,false);
 assert.equal(c('open notepad',{explicit:true}).accepted,true);
 assert.equal(c('ডিআই ডাইভ ফাইল খুলুন').accepted,true);
 assert.equal(c('ফাইল খুলুন').accepted,false);
 assert.equal(c('ডিআই ডাইভ ধন্যবাদ').accepted,false);
});

test('explicit HUD push-to-talk never requires wake word and never drops natural or conversational speech',()=>{
 for(const wake of ['ডি ডাইভ','ডি ড্রাইভ','ডি আই ডাইভ','ডিআই ড্রাইভ']){
   assert.equal(c(wake+' WhatsApp এ গিয়ে মেসেজ পাঠাও').accepted,true,wake);
 }
 assert.equal(c('আমার WhatsApp এ গিয়ে Sharmin কে হাই লিখে মেসেজ পাঠাও',{explicit:true,confidence:.2}).accepted,true);
 assert.equal(c('এখন হোয়াটসঅ্যাপ ওপেন করে Sarmin কে Test Hi লিখো',{explicit:true,source:'hud_mic'}).accepted,true);
 assert.equal(c('ক্যালকুলেটর ওপেন করে দুই প্লাস দুই চার টেস্ট করো',{explicit:true,source:'hud_mic'}).accepted,true);
 assert.equal(c('hello',{explicit:true,source:'hud_mic'}).accepted,true);
 assert.equal(c('আমাদের প্রজেক্টের বর্তমান অবস্থা কী?',{explicit:true,source:'hud_mic'}).accepted,true);
 assert.equal(c('WhatsApp এ গিয়ে মেসেজ পাঠাও').accepted,false);
 assert.equal(c('DI Dive WhatsApp message send',{confidence:.2}).accepted,false);
});
