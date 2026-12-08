// The example: Chiffchaff, a chat app. All of it is sample content.
// A feature: what you say, its name in a release, the four tasks the hive splits it into,
// the launch post as [kept, cut while tightening, kept], and the headline on the graphic.
const F=(k,say,name,tasks,post,head)=>({k,say,name,tasks,post,head});
const FEATURES=[
  F('seal',"Let's integrate end-to-end encryption.",'End-to-end encryption',['Key exchange','Encrypt messages','Encrypt files','Security review'],
    ['Your chats are now end-to-end encrypted. Only you and the people you write to can read them. Not even us',', however nicely anyone asks','.'],'Only you two<br>can read it.'),
  F('apps','Ship mini apps.','Mini apps',['App container','Permissions','App directory','Review flow'],
    ['Mini apps are here. Split a bill, plan a trip or pick a film',' with your friends',', without leaving the chat.'],'Apps, right<br>in the chat.'),
  F('stream','Add streaming messages for AI bots.','Streaming bot replies',['Streaming API','Message updates','Bot SDK','Rate limits'],
    ['Bots can now stream their replies. You read the answer as it is written',', word by word','.'],'Read it as<br>it’s written.'),
  F('wave','Turn voice notes into text.','Voice note transcripts',['Transcription','Languages','Transcript search','Privacy review'],
    ['Can’t listen right now? Every voice note now comes with a transcript',' you can read anywhere','.'],'Read your<br>voice notes.'),
  F('clock','Let people schedule a message.','Scheduled send',['Send queue','Time picker','Time zones','Edit while queued'],
    ['Write it now, send it later. Scheduled send is here',' for every chat','.'],'Send it<br>later.'),
  F('poll','Add polls to group chats.','Polls',['Poll composer','Voting','Live results','Closing a poll'],
    ['Pizza or tacos? Settle it with a poll',' in any group chat','.'],'Ask the<br>group.'),
  F('fade','Add disappearing messages.','Disappearing messages',['Timers','Delete everywhere','Screenshot notice','Settings'],
    ['Some things shouldn’t stay. Set a timer and the message is gone',' from every device',' when you say.'],'Gone when<br>you say.'),
  F('grid','Make photos searchable.','Photo search',['On-device index','Search field','Results grid','Privacy review'],
    ['That photo from last summer? Search your chats for what is in the picture',', not just the caption','.'],'Find that<br>photo.'),
  F('call','Add group calls.','Group calls',['Call setup','Up to 12 people','Screen sharing','Network fallback'],
    ['Group calls are here. Up to 12 people, one tap',' from any group chat','.'],'Everyone,<br>on one call.'),
  F('pair','Sync chats across devices.','Multi-device sync',['Device linking','History sync','Read state','Sign out everywhere'],
    ['Start on your phone, finish on your laptop. Your chats now follow you',' to every device','.'],'Pick up where<br>you left off.')
];
// What had already shipped when the example starts.
const SHIPPED=F('thread','','Threads',[],['Replies now stay together. Start a thread on any message',' in any chat',' and keep the side conversation out of the main one.'],'Keep the<br>thread.');

// The post before that one. It is on the card when the example starts.
const PAST=F('tap','','Reactions',[],['Reactions are here. Press and hold any message to answer without typing a word.','',''],'Say it<br>with a tap.');

// A report: where it came from, the task it becomes, the line it leaves in What changed. The last flag marks a critical one.
const R=(src,t,fix,crit)=>({src,t,fix,crit:!!crit});
const REPORTS=[
  R('App Store review','Typing indicator gets stuck','Typing indicator no longer sticks'),
  R('Support email','Notifications arrive twice','Notifications arrive once'),
  R('Crash report','Crash when sending a photo','Fixed a crash when sending a photo',1),
  R('Support chat','Search misses old messages','Search finds old messages'),
  R('App Store review','Voice notes stop at 60 seconds','Voice notes can run longer'),
  R('Crash report','Crash on opening a large group','Fixed a crash in large groups',1),
  R('Support chat','Keyboard covers the last message','Keyboard no longer hides messages'),
  R('Support email','Group names are cut off','Long group names fit'),
  R('App Store review','Link previews load slowly','Faster link previews'),
  R('Support email','Contacts sync twice','Contacts sync once'),
  R('Crash report','Call drops when Wi-Fi changes','Calls survive a network change',1),
  R('App Store review','Dark mode flashes white','No white flash in dark mode'),
  R('Support chat','Read receipts out of order','Read receipts in order'),
  R('Support email','Can’t paste images on desktop','Paste images on desktop'),
  R('Support chat','Drafts are not saved','Drafts are saved'),
  R('Crash report','Crash when pasting a long message','Fixed a crash on long messages',1),
  R('App Store review','Unread count stuck at 1','Unread count clears'),
  R('Support email','Photos arrive sideways','Photos keep their rotation'),
  R('Support chat','Muted chats still buzz','Muted chats stay quiet'),
  R('App Store review','Stickers load slowly','Faster stickers')
];
const STAGES=['Building','In review','Testing','Ready'];
const REPLIES=['On it. Four tasks, in the next release.','Split into four tasks. They ship with the next release.','Started. Four tasks, out with the next release.'];
const plural=(n,w,p)=>n+' '+(n===1?w:p||w+'s');
// What the strip says, in plain words, when something happens.
const SAY={
  start:'A chat app, run by the hive. Say what you want next.',
  heard:f=>`Four tasks started for ${f.name.toLowerCase()}.`,
  report:r=>`${/^A/.test(r.src)?'An':'A'} ${r.src.toLowerCase().replace('app store','App Store')} became a task.`,
  patch:v=>`Critical fix ${v} went out right away.`,
  relAsk:v=>`Release ${v} is ready. It needs your yes.`,
  relOut:v=>`Release ${v} went out on schedule.`,
  relYes:v=>`You shipped ${v}.`,
  postStart:v=>`Writing the launch post for ${v}.`,
  postAsk:'The launch post needs your yes.',
  posted:'Posted to X and Instagram.',
  gate:(name,on)=>on?`${name} wait for your yes again.`:`${name} now go out without asking.`,
  none:'Nothing to ship this time.',paused:'Paused.',reset:'Started over.'
};
