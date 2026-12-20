const examples = [
  {
    "name": "Growth Fund II",
    "threads": [
      "Closing checklist",
      "Exit scenarios",
      "Investor questions",
      "Commitments ledger",
      "Tax estimates",
      "Signature pages",
      "Reserves plan",
      "Competitor notes",
      "Bank mandates",
      "Annual report",
      "Audit pack",
      "Cap tables",
      "Legal diligence",
      "Foreign filings",
      "Data room",
      "Expense reports",
      "Technical diligence",
      "Financial diligence",
      "Year-end close",
      "Pro rata rights",
      "Co-investor list",
      "Auditor questions",
      "Website news",
      "Subscription papers",
      "Metric requests",
      "Voting record",
      "Deal pipeline",
      "New investor forms",
      "Credit line",
      "Withholding tax",
      "Tax forms",
      "Convertible notes",
      "Board calendar",
      "Fund III deck",
      "Runway watch",
      "Board minutes",
      "Fund terms summary",
      "Portfolio hiring",
      "Committee minutes",
      "Fee offsets",
      "Portfolio valuations",
      "Impact report",
      "Board decks",
      "Vendor contracts",
      "Wire instructions",
      "Follow-on model",
      "Sourcing list",
      "Compliance calendar",
      "Side letters",
      "Portfolio numbers",
      "Press mentions",
      "Investor tax packs",
      "Newsletter",
      "Accounting",
      "Information rights",
      "Pipeline review",
      "Background checks",
      "Board seat tracker",
      "Comparable companies",
      "Audit confirmations",
      "Annual meeting",
      "Capital call 7",
      "Fair value memo",
      "Follow-on memo",
      "Bridge round",
      "Q3 investor letter",
      "Fund one-pager",
      "Carry model",
      "Portfolio dashboard",
      "Quarterly report",
      "Regulatory filing",
      "Distribution notice",
      "Term sheet review",
      "Committee pack",
      "Deal memo",
      "Secondary offer",
      "Capital accounts",
      "Investor checks",
      "Intro requests",
      "Thesis notes",
      "Founder updates",
      "Reference calls",
      "Investor updates",
      "Sector report",
      "Investor portal",
      "Sanctions screening",
      "Advisory board notes",
      "Cash forecast",
      "Customer calls",
      "Valuation policy",
      "Fee calculation",
      "Conflicts register",
      "Event invites",
      "Analyst hiring",
      "Market map",
      "Legal bills",
      "Prospect list",
      "Payments",
      "Bank reconciliation",
      "Identity checks",
      "Insurance renewal",
      "Expense allocation",
      "Budget against actual",
      "Drawdown schedule"
    ],
    "lines": {
      "Annual meeting": "Holding its slides for Q3 investor letter",
      "Capital call 7": "Drafting 38 notices from Commitments ledger",
      "Tax estimates": "Waiting for the final numbers in Audit pack",
      "Q3 investor letter": "Drafted in your voice from Portfolio valuations",
      "Audit pack": "Pulling the support behind Portfolio valuations",
      "Deal memo": "Building its model from Data room",
      "Investor portal": "Statements match Commitments ledger",
      "Board decks": "9 decks read, 3 risks flagged for Monday",
      "Payments": "4 payments made this week, all matched",
      "Accounting": "October is closed, November is open",
      "Insurance renewal": "Quote checked against last year, cover unchanged"
    },
    "asks": [
      {
        "route": [
          [
            "Q3 investor letter",
            "Drafted in your voice from Portfolio valuations",
            "Approved. Going out through Investor portal"
          ],
          [
            "Investor portal",
            "Statements match Commitments ledger",
            "Posting Q3 investor letter to all 38"
          ],
          [
            "Annual meeting",
            "Holding its slides for Q3 investor letter",
            "Building its slides from Q3 investor letter"
          ]
        ],
        "act": "Approve",
        "detail": [
          "4 pages, from the closed valuations",
          "Going to 38 investors today"
        ]
      },
      {
        "route": [
          [
            "Insurance renewal",
            "Quote checked against last year, cover unchanged",
            "Renewed for a year, and handed to Payments"
          ],
          [
            "Payments",
            "4 payments made this week, all matched",
            "Paid $4,800 and sent the invoice to Accounting"
          ],
          [
            "Accounting",
            "October is closed, November is open",
            "Filed the invoice from Payments under insurance"
          ]
        ],
        "act": "Pay",
        "detail": [
          "$4,800, the same cover as last year",
          "Invoice filed by Accounting"
        ]
      }
    ]
  },
  {
    "name": "Booking app",
    "threads": [
      "Push notifications",
      "Release notes",
      "Data export",
      "Dark mode",
      "Accessibility pass",
      "Time zones",
      "Group bookings",
      "Screen reader labels",
      "Blog post",
      "Tablet layout",
      "Partner API",
      "Sign-in with Apple",
      "Demo video",
      "Churn report",
      "Gift cards",
      "Load test",
      "Help center",
      "Uptime alerts",
      "Offline mode",
      "Reviews prompt",
      "Pricing page",
      "Calendar sync",
      "API docs",
      "Press kit",
      "Customer survey",
      "Status page",
      "Privacy policy",
      "No-show fees",
      "Flaky tests",
      "Referral codes",
      "Crash reports",
      "Launch email",
      "Backup test",
      "Win-back emails",
      "Support replies",
      "Feature requests",
      "Crash on resume",
      "Database upgrade",
      "Roadmap",
      "Recurring bookings",
      "App Store page",
      "Payment retries",
      "Free trial emails",
      "Staff calendars",
      "Account deletion",
      "Weekly numbers",
      "Website refresh",
      "Beta testers",
      "Release 4.2",
      "Error tracking",
      "Battery drain fix",
      "Onboarding",
      "Code review",
      "Dependency updates",
      "Refund flow",
      "Security review",
      "Pricing test",
      "Waitlist",
      "Social posts",
      "Slow search fix",
      "Reminders",
      "Bug triage",
      "Play Store listing",
      "Tax by country",
      "Translations"
    ],
    "lines": {
      "Help center": "Retaking 9 screenshots to match Release 4.2",
      "Reminders": "Adding a first-week nudge, after Churn report",
      "Support replies": "41 answered, 3 about the fix in Release 4.2",
      "Release 4.2": "Offline mode and Waitlist tested together",
      "Launch email": "Written, and sent once Release 4.2 is live",
      "Translations": "Updating Spanish and German for Waitlist",
      "App Store page": "New screenshots ready for Release 4.2",
      "Security review": "2 issues found in the sign-in, and both fixed",
      "Uptime alerts": "Quiet for six days, and still watching",
      "Social posts": "Three posts drafted for the launch"
    },
    "asks": [
      {
        "route": [
          [
            "Release 4.2",
            "Offline mode and Waitlist tested together",
            "Live, and rolling out to everyone this hour"
          ],
          [
            "Help center",
            "Retaking 9 screenshots to match Release 4.2",
            "Publishing 9 new screenshots for Release 4.2"
          ],
          [
            "Uptime alerts",
            "Quiet for six days, and still watching",
            "Watching Release 4.2 roll out, ready to fix"
          ]
        ],
        "act": "Go live",
        "detail": [
          "2 changes, tested together",
          "Help center and Uptime alerts were told"
        ]
      },
      {
        "route": [
          [
            "Launch email",
            "Written, and sent once Release 4.2 is live",
            "Approved, and timed to go out with Release 4.2"
          ],
          [
            "Social posts",
            "Three posts drafted for the launch",
            "Scheduled for the same hour as Launch email"
          ],
          [
            "Support replies",
            "41 answered, 3 about the fix in Release 4.2",
            "Briefed on what Launch email announces"
          ]
        ],
        "act": "Approve",
        "detail": [
          "Goes out once the release is live",
          "Timed to the release, with the posts"
        ]
      }
    ]
  },
  {
    "name": "Summer campaign",
    "threads": [
      "Case study",
      "Motion graphics",
      "Call sheets",
      "Permits",
      "Award entry",
      "Week 1 results",
      "Key visual",
      "Asset library",
      "Test plan",
      "Shoot wrap",
      "Location scout",
      "Story ads",
      "Usage rights",
      "Subtitles",
      "Press release",
      "Competitor watch",
      "Photographer brief",
      "Wrap report",
      "Behind the scenes",
      "Sound mix",
      "Trend scan",
      "Alt text",
      "Sample kits",
      "Creator contracts",
      "Copy deck",
      "Illustration set",
      "Media plan",
      "Creator briefs",
      "Tuning notes",
      "Photo retouch",
      "Launch event",
      "Client review",
      "Accessibility check",
      "Film storyboard",
      "Freelancer bookings",
      "Press list",
      "Vertical edits",
      "Talent releases",
      "Icon set",
      "Crew catering",
      "Moodboard",
      "Props list",
      "Weekly report",
      "Hashtag check",
      "Search ads",
      "Colour grade",
      "Shoot schedule",
      "Ad schedule",
      "Casting",
      "Landing page",
      "Tracking links",
      "Results report",
      "Billboard",
      "File naming",
      "Legal review",
      "Survey results",
      "Colour palette",
      "Radio script",
      "Music licence",
      "Bus shelters",
      "Shot list",
      "Invoices",
      "Shop displays",
      "Travel bookings",
      "Edit notes",
      "Wardrobe",
      "Statement of work",
      "Logo animation",
      "Print ads",
      "Type choices",
      "Studio calendar",
      "Budget tracker",
      "Podcast read",
      "Claims check",
      "Creator posts",
      "Translations",
      "Guest list",
      "Thank-you notes",
      "Campaign idea",
      "Ad sizes",
      "Banner ads",
      "Timesheets",
      "Email series",
      "Insurance",
      "Audience research",
      "Cutdowns",
      "Client deck",
      "Deliverables list",
      "Social templates",
      "Voiceover",
      "Retainer report"
    ],
    "lines": {
      "Print ads": "Matching its colours to Key visual",
      "Cutdowns": "Cutting 6, 15 and 30 seconds for Media plan",
      "Landing page": "Waiting for the hero shot from Photo retouch",
      "Key visual": "3 routes, each drawn to the line in Campaign idea",
      "Translations": "5 languages done, from the final Copy deck",
      "Creator briefs": "12 sent, each with the line from Copy deck",
      "Budget tracker": "Updated with the fee in Music licence",
      "Weekly report": "Written from what every thread did this week",
      "Creator contracts": "12 drafted, checked against Usage rights"
    },
    "asks": [
      {
        "route": [
          [
            "Key visual",
            "3 routes, each drawn to the line in Campaign idea",
            "Approved, and now the look of the whole campaign"
          ],
          [
            "Print ads",
            "Matching its colours to Key visual",
            "Set in 3 sizes, in the look of Key visual"
          ],
          [
            "Cutdowns",
            "Cutting 6, 15 and 30 seconds for Media plan",
            "Opening every cut on the frame from Key visual"
          ]
        ],
        "act": "Approve",
        "detail": [
          "3 routes, from the approved idea",
          "Print ads and Cutdowns have it"
        ]
      },
      {
        "route": [
          [
            "Creator contracts",
            "12 drafted, checked against Usage rights",
            "Sent to 12 creators to sign"
          ],
          [
            "Creator briefs",
            "12 sent, each with the line from Copy deck",
            "Sent as each creator signs Creator contracts"
          ],
          [
            "Budget tracker",
            "Updated with the fee in Music licence",
            "Holding $18,000 for fees, from Creator contracts"
          ]
        ],
        "act": "Send",
        "detail": [
          "12 contracts, checked against usage rights",
          "12 creators, to sign this week"
        ]
      }
    ]
  },
  {
    "name": "Sleep study",
    "threads": [
      "Preregistration",
      "Power analysis",
      "Paper draft",
      "Pilot results",
      "Robustness checks",
      "Co-author edits",
      "Missing data",
      "Poster",
      "Coding scheme",
      "Ethics renewal",
      "Conference talk",
      "Data management plan",
      "Sample size",
      "Interview transcripts",
      "Participant payments",
      "Figures",
      "Supplement",
      "Travel grant",
      "Sensor calibration",
      "Literature review",
      "Follow-up survey",
      "Grant report",
      "Equipment loans",
      "Effect sizes",
      "Press summary",
      "Sleep diaries",
      "Next grant",
      "Open review",
      "Student projects",
      "Reference list",
      "Data cleaning",
      "Lab meeting notes",
      "Lab budget",
      "Analysis",
      "Code and data",
      "Thesis chapter",
      "Dataset licence",
      "Plain summary",
      "Methods",
      "Related work watch",
      "Cover letter",
      "Teaching slides",
      "Reading group",
      "Collaborator emails",
      "Recruitment",
      "Consent forms",
      "Journal shortlist",
      "Ethics amendment",
      "Abstract",
      "Replication plan",
      "Reviewer replies",
      "Outlier checks"
    ],
    "lines": {
      "Cover letter": "Drafted around the answers in Reviewer replies",
      "Figures": "Redrawing figure 2 from the rerun in Analysis",
      "Methods": "Says why 6 people were left out of Data cleaning",
      "Reviewer replies": "14 answers, from the rerun in Analysis",
      "Paper draft": "Rewriting its results to match Analysis",
      "Reference list": "2 retracted papers dropped, after Literature review",
      "Code and data": "Packaging both, so anyone can rerun Analysis",
      "Conference talk": "12 slides, with the plots from Figures",
      "Grant report": "Year 2 written up from Paper draft",
      "Lab budget": "8% left for the year, sensors ordered",
      "Next grant": "Outline drafted, waiting on year 2"
    },
    "asks": [
      {
        "route": [
          [
            "Reviewer replies",
            "14 answers, from the rerun in Analysis",
            "Sent to the journal with the revised paper"
          ],
          [
            "Cover letter",
            "Drafted around the answers in Reviewer replies",
            "Sent with it, pointing to Reviewer replies"
          ],
          [
            "Conference talk",
            "12 slides, with the plots from Figures",
            "Says the paper is in revision, after Reviewer replies"
          ]
        ],
        "act": "Send",
        "detail": [
          "14 points answered with the new analysis",
          "With the revised paper"
        ]
      },
      {
        "route": [
          [
            "Grant report",
            "Year 2 written up from Paper draft",
            "Approved and filed with the funder"
          ],
          [
            "Lab budget",
            "8% left for the year, sensors ordered",
            "Closed year 2 to match Grant report"
          ],
          [
            "Next grant",
            "Outline drafted, waiting on year 2",
            "Started from what Grant report promises next"
          ]
        ],
        "act": "Approve",
        "detail": [
          "Year 2, written from the paper draft",
          "Filed with the funder"
        ]
      }
    ]
  },
  {
    "name": "Ceramics shop",
    "threads": [
      "Lifestyle shoot",
      "Instagram posts",
      "Packaging",
      "Insurance",
      "Profit by product",
      "Stockist map",
      "Gift cards",
      "Welcome emails",
      "Monthly report",
      "Market stall",
      "Customs forms",
      "Studio open day",
      "Customer survey",
      "Glaze recipes",
      "Sales tax",
      "Reviews",
      "Currency prices",
      "Cash forecast",
      "Abandoned baskets",
      "Photo backdrop",
      "Collaboration",
      "Newsletter",
      "Bundle offers",
      "New shapes",
      "Blog",
      "Wholesale list",
      "Ads",
      "Loyalty points",
      "Gift wrap",
      "Workshop tickets",
      "Press requests",
      "Search listings",
      "Restock alerts",
      "Pinterest boards",
      "Holiday calendar",
      "Helper hours",
      "Shop policies",
      "Cost per piece",
      "Seconds sale",
      "Kiln schedule",
      "Autumn collection",
      "Supplier prices",
      "Site speed",
      "Trade fair",
      "Product descriptions",
      "Class schedule",
      "Slow sellers",
      "Stock count",
      "Firing log",
      "Breakage report",
      "Bestsellers",
      "Shipping labels",
      "Discount codes",
      "Supplier visit",
      "Customer replies",
      "Café orders",
      "Care cards",
      "Price check",
      "Gift guide",
      "Photo shoot plan",
      "Preorders",
      "Studio rent",
      "Clay and glaze order",
      "Payment methods",
      "Winter collection",
      "Size guide",
      "Short videos",
      "Checkout test",
      "Returns",
      "Colour tests",
      "Charity auction",
      "Courier claims",
      "Shipping rates",
      "Marketplace listing",
      "Custom orders",
      "Bookkeeping",
      "Wedding registry",
      "Product photos"
    ],
    "lines": {
      "Newsletter": "Waiting for Autumn collection to go live",
      "Ads": "Pausing the mugs that sold out, by Stock count",
      "Holiday calendar": "Setting last order dates from Shipping rates",
      "Autumn collection": "18 pieces listed, shot in Product photos",
      "Clay and glaze order": "$312 with your supplier, from Stock count",
      "Wholesale list": "Pricing for 4 cafés from Cost per piece",
      "Customer replies": "Giving restock dates from Stock count",
      "Market stall": "Packing list made from Stock count",
      "Instagram posts": "Nine posts drafted for the autumn pieces",
      "Bookkeeping": "October closed, sales tax set aside",
      "Kiln schedule": "Two firings this week, both full"
    },
    "asks": [
      {
        "route": [
          [
            "Autumn collection",
            "18 pieces listed, shot in Product photos",
            "Live in your shop, all 18 pieces"
          ],
          [
            "Newsletter",
            "Waiting for Autumn collection to go live",
            "Sending, now that Autumn collection is live"
          ],
          [
            "Instagram posts",
            "Nine posts drafted for the autumn pieces",
            "Posting three pieces from Autumn collection"
          ]
        ],
        "act": "Go live",
        "detail": [
          "18 pieces, with photos and prices",
          "18 pieces in your shop"
        ]
      },
      {
        "route": [
          [
            "Clay and glaze order",
            "$312 with your supplier, from Stock count",
            "Paid, and arriving on Thursday"
          ],
          [
            "Bookkeeping",
            "October closed, sales tax set aside",
            "Filed Clay and glaze order as supplies"
          ],
          [
            "Kiln schedule",
            "Two firings this week, both full",
            "Planned around Clay and glaze order"
          ]
        ],
        "act": "Pay",
        "detail": [
          "$312 with your supplier",
          "$312 to your supplier"
        ]
      }
    ]
  },
  {
    "name": "Our wedding",
    "threads": [
      "Invitations",
      "Dress fittings",
      "Drinks",
      "Honeymoon",
      "Playlist",
      "Signs",
      "Supplier payments",
      "Menu cards",
      "Vows",
      "Thank-you notes",
      "Rehearsal dinner",
      "Guest list",
      "Venue",
      "Hotel rooms",
      "Seating plan",
      "Speeches",
      "Brunch",
      "Place cards",
      "Suits",
      "Catering",
      "Hair and makeup",
      "Gift list",
      "Kids’ table",
      "Rain plan",
      "Website",
      "Flowers",
      "Photo booth",
      "Ceremony",
      "Marriage licence",
      "Shuttle bus",
      "Lighting",
      "Airport pickups",
      "Music",
      "Day plan",
      "Rings",
      "Decorations",
      "Budget",
      "Photographer",
      "Cake"
    ],
    "lines": {
      "Budget": "$1,400 left, after the quote in Catering",
      "Seating plan": "Redone for 94, after six said no in Guest list",
      "Flowers": "Ordering one table fewer, after Seating plan",
      "Catering": "Menu for 94, planned from Guest list",
      "Airport pickups": "Timing 14 arrivals around Day plan",
      "Website": "Kept up to date with Hotel rooms and the Day plan",
      "Photographer": "Booked, with a shot list that follows Day plan",
      "Supplier payments": "3 deposits due, checked against Budget",
      "Honeymoon": "Flights held for 48 hours, 3 hotels to choose from",
      "Thank-you notes": "Addresses ready, from Guest list"
    },
    "asks": [
      {
        "route": [
          [
            "Catering",
            "Menu for 94, planned from Guest list",
            "Confirmed with the caterer for 94"
          ],
          [
            "Budget",
            "$1,400 left, after the quote in Catering",
            "Settled at $1,400 left, with Catering confirmed"
          ],
          [
            "Seating plan",
            "Redone for 94, after six said no in Guest list",
            "Marking the 7 vegetarian seats, from Catering"
          ]
        ],
        "act": "Confirm",
        "detail": [
          "94 guests, 7 vegetarian, $6,200",
          "For 94, 7 of them vegetarian"
        ]
      },
      {
        "route": [
          [
            "Honeymoon",
            "Flights held for 48 hours, 3 hotels to choose from",
            "Booked two flights and seven nights"
          ],
          [
            "Website",
            "Kept up to date with Hotel rooms and the Day plan",
            "Says you are away for a week, from Honeymoon"
          ],
          [
            "Thank-you notes",
            "Addresses ready, from Guest list",
            "Set for the week after Honeymoon"
          ]
        ],
        "act": "Book",
        "detail": [
          "Flights held for 48 hours",
          "Two flights and seven nights"
        ]
      }
    ]
  }
]
// Formula engine adapted from the flagship page for Valuations and Order.
// Every cell is a field. A cell that starts with = is worked out from numbers, other cells, + - * / and brackets, and from SUM, AVERAGE, MIN, MAX and ROUND
// over cells or a range (B2:B7). A cell shows its value until it takes the focus, then what it really holds, which the bar over the grid shows too and can change.
// Whatever on the page is marked data-bind="sheet!CELL" follows that cell: the figures in a letter, the amount on an ask.
// Nothing is evaluated as script: the page's policy forbids it, and so does this.
{
  const FMT={n1:v=>v.toFixed(1),n2:v=>v.toFixed(2),x2:v=>v.toFixed(2)+'×',i:v=>String(Math.round(v)),m1:v=>'$'+v.toFixed(1)+'m',d0:v=>'$'+Math.round(v).toLocaleString('en-US')};
  const fmt=(v,f)=>typeof v!=='number'?v:!isFinite(v)?'#ERR':FMT[f]?FMT[f](v):String(Math.round(v*1e6)/1e6);
  const sum=a=>a.reduce((x,y)=>x+y,0);
  const FN={SUM:sum,AVERAGE:a=>sum(a)/a.length,MIN:a=>Math.min(...a),MAX:a=>Math.max(...a),ROUND:a=>{const p=10**(a[1]||0);return Math.round(a[0]*p)/p}};
  const REF=/^[A-Z]\d\d?$/,NUM=/^[-+]?(\d+\.?\d*|\.\d+)$/;
  const work=(src,cell)=>{
    const t=src.toUpperCase().match(/\d*\.?\d+|[A-Z]+\d*|[^\sA-Z\d]/g)||[];let i=0;
    const num=v=>{if(typeof v!=='number'||isNaN(v))throw 0;return v};
    const expr=()=>{let v=term();while(t[i]==='+'||t[i]==='-')v=t[i++]==='+'?v+term():v-term();return v};
    const term=()=>{let v=fac();while(t[i]==='*'||t[i]==='/')v=t[i++]==='*'?v*fac():v/fac();return v};
    const fac=()=>{
      const k=t[i++];
      if(k==='-')return -fac();
      if(k==='+')return fac();
      if(k==='('){const v=expr();if(t[i++]!==')')throw 0;return v}
      if(/^[\d.]/.test(k||''))return +k;
      if(REF.test(k||'')){const v=cell(k);return v===''?0:num(v)}
      if(!FN[k]||t[i++]!=='(')throw 0;
      const a=[];
      while(t[i]!==')'){
        if(REF.test(t[i]||'')&&t[i+1]===':'&&REF.test(t[i+2]||'')){
          const p=t[i],q=t[i+2];i+=3;
          for(let c=p.charCodeAt(0);c<=q.charCodeAt(0);c++)for(let r=+p.slice(1);r<=+q.slice(1);r++){const v=cell(String.fromCharCode(c)+r);if(typeof v==='number')a.push(num(v))}
        }else a.push(expr());
        if(t[i]===',')i++;else if(t[i]!==')')throw 0;
      }
      i++;if(!a.length)throw 0;return FN[k](a);
    };
    const v=expr();if(i<t.length)throw 0;return v;
  };
  for(const root of $$('.sh')){
    const ins=$$('.sg input',root),raw={},by={},at=$('.fx-a',root),bar=$('.fx-in',root);let cur=ins[0],was='',memo={},shown=false;
    for(const n of [...ins,bar]){n.autocomplete='off';n.spellcheck=false;n.setAttribute('autocapitalize','off')}
    for(const n of ins){raw[n.dataset.c]=n.value;by[n.dataset.c]=n}
    // What a cell is worth: a number ($1,200 is one), some words, or what its formula works out to, each worked out once a pass (memo).
    // A cell that leads back to itself is an error, not a loop: it is marked as one before it is worked out, so meeting it again on the way ends there.
    const val=c=>{
      if(c in memo)return memo[c];
      const r=(raw[c]||'').trim();
      if(r[0]!=='='){const n=r.replace(/^\$/,'').replace(/(\d),(?=\d{3}(\D|$))/g,'$1');return memo[c]=NUM.test(n)?+n:r}
      memo[c]=NaN;
      try{memo[c]=work(r.slice(1),val)}catch(e){}
      return memo[c];
    };
    const show=()=>{
      memo={};
      for(const n of ins){
        const value=val(n.dataset.c), format=n.dataset.f;
        const blank=!n.defaultValue && value==='';
        const invalid=format!=='t' && !blank && !Number.isFinite(value);
        n.setAttribute('aria-invalid',String(invalid));
        const display=invalid?'#ERR':fmt(value,format);
        n.dataset.display=display;
        if(n!==document.activeElement)n.value=display;
      }
      // Whatever follows a cell changes with it, in the same pass: a figure that changed is marked for a moment, wherever it is written.
      for(const b of $$(`[data-bind^="${root.dataset.sheet}!"]`)){
        const t=fmt(val(b.dataset.bind.split('!')[1]),b.dataset.f);
        if(b.textContent===t)continue;
        b.textContent=t;
        if(shown)animate(b,'tick');
      }
      shown=true;
    };
    const pick=n=>{cur.classList.remove('at');cur=n;n.classList.add('at');at.textContent=n.dataset.c;if(document.activeElement!==bar)bar.value=raw[n.dataset.c]};
    // A cell shows what it really holds while it has the focus. What it held then (was) is what Escape goes back to.
    root.addEventListener('focusin',e=>{
      const n=e.target;
      if(n.dataset.c){pick(n);n.value=raw[n.dataset.c];n.select()}
      if(n.dataset.c||n===bar)was=raw[cur.dataset.c];
    });
    root.addEventListener('focusout',e=>{if(e.target.dataset.c)show()});
    root.addEventListener('input',e=>{
      const n=e.target;
      if(n===bar)raw[cur.dataset.c]=bar.value;else if(n.dataset.c){raw[n.dataset.c]=n.value;bar.value=n.value}else return;
      show();root.dispatchEvent(new CustomEvent('sheet',{bubbles:true}));
    });
    root.addEventListener('keydown',e=>{
      const n=e.target,c=cur.dataset.c;
      // Escape first takes back what was being typed. Leave the other edits alone.
      if(e.key==='Escape'){
        if((n===bar||n===cur)&&raw[c]!==was){e.preventDefault();raw[c]=bar.value=was;if(n===cur){n.value=was;n.select()}show();root.dispatchEvent(new CustomEvent('sheet'))}
        return;
      }
      // Enter and the up and down arrows move along a column, as a spreadsheet's do. From the bar, Enter goes back to the cell.
      const d=e.key==='Enter'?(e.shiftKey?-1:1):e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0;
      if(!d)return;
      if(n===bar){if(e.key==='Enter'){e.preventDefault();cur.focus()}return}
      if(!n.dataset.c)return;
      const to=by[c[0]+(+c.slice(1)+d)];
      if(to){e.preventDefault();to.focus()}
    });
    // The sheet opens on its first figure, ringed and ready to be changed.
    show();pick(ins.find(n=>n.inputMode==='decimal'&&NUM.test(n.defaultValue))||cur);
  }
}

// File edits stay in the mounted sheets. Each decision belongs to one route.
const model = examples.map(example=>({...example, active:0,done:[false,false]}))
const picks = $$('#projects .choices button')
// Each project's two Asks and their answers are on the page (02-projects.html); the open project's are shown.
const askButtons = $$('#asks button')
const answers = $$('.decision .resolve')
const mine = list => list.filter(b=>+b.dataset.p===project)
const answer = () => answers.find(b=>+b.dataset.p===project && +b.dataset.n===activeProject().active)
const cloud = $('.nodes')
const order = $('[data-sheet="shop-order"]')
let project = 0
let markers = []
let route = []
const shared = $('.shared')
const activeProject = () => model[project]
const artwork = () => $('[name=kv]:checked + span').textContent
const amount = () => $('[data-c=D6]',order).dataset.display
const cost = text => text.replace('$312',()=>'$'+amount())
const tell = text => { $('#changes').textContent=text }

function inspect(i, persistent=false) {
  if(!markers[i])return
  const p = activeProject(), label=p.threads[i]
  const lane = p.asks.findIndex(a=>a.route.some(([name])=>name===label))
  const other = p.asks[lane]?.route.find(([name])=>name===label)
  $('#inspected').textContent = label
  $('#context').textContent = cost(other?.[p.done[lane]?2:1] || p.lines[label] || p.name+' / Thread '+(i+1)+' of '+markers.length)
  $$('.tracer').forEach(line=>line.classList.toggle('tracing',line.dataset.source===label))
  $('.lit',cloud)?.classList.remove('lit')
  markers[i].classList.add('lit')
  if(persistent){
    $('button[tabindex="0"]',cloud)?.setAttribute('tabindex','-1')
    markers[i].tabIndex=0
    p.inspected=i
    tell(label+'. '+$('#context').textContent)
  }
}

function constellation(p) {
  markers=p.threads.map((name,i)=>{
    const b=document.createElement('button')
    b.className=p.lines[name]?'named':''
    b.setAttribute('aria-label',name)
    b.tabIndex=-1
    b.onclick=()=>inspect(i,true)
    b.onpointerenter=e=>{if(e.pointerType==='mouse') inspect(i)}
    b.onfocus=()=>inspect(i,true)
    b.onkeydown=e=>{
      const stride=Math.round(cloud.clientWidth/b.getBoundingClientRect().width)
      const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-stride,ArrowDown:stride,Home:-i,End:markers.length-1-i}[e.key]
      if(offset!==undefined){
        e.preventDefault()
        markers[Math.min(markers.length-1,Math.max(0,i+offset))].focus({preventScroll:true})
      }
    }
    return b
  })
  cloud.replaceChildren(...markers)
  cloud.onpointerleave=()=>inspect(markers.findIndex(m=>m.tabIndex===0))
}

function connect() {
  const centre=b=>[b.offsetLeft+b.offsetWidth/2,b.offsetTop+b.offsetHeight/2]
  const wire=$('#wires')
  wire.replaceChildren()
  // The threads a decision reaches hold it together: each is joined to the other two, and none of them comes first.
  const at=route.map(i=>centre(markers[i]))
  const held=document.createElementNS(ns,'path')
  held.setAttribute('d',at.map(([x,y],i)=>{
    const [nx,ny]=at[(i+1)%at.length]
    return 'M'+x+' '+y+'Q'+((x+nx)/2)+' '+((y+ny)/2-26)+' '+nx+' '+ny
  }).join(''))
  held.classList.add('held')
  wire.append(held)
  // Every named conversation can reference another part of the project.
  for(const [title,detail] of Object.entries(activeProject().lines)){
    const first=markers[activeProject().threads.indexOf(title)]
    const related=markers[activeProject().threads.findIndex(t=>detail.includes(t))]
    if(!first||!related||first===related)continue
    const trace=document.createElementNS(ns,'path')
    const [x1,y1]=centre(first),[x2,y2]=centre(related)
    trace.setAttribute('d','M'+x1+' '+y1+'Q'+((x1+x2)/2-14)+' '+((y1+y2)/2-32)+' '+x2+' '+y2)
    trace.classList.add('tracer')
    trace.classList.toggle('tracing',title===$('#inspected').textContent)
    trace.dataset.source=title
    wire.append(trace)
  }
}
new ResizeObserver(connect).observe(cloud)

const prompts=[
  ['Send to 38 investors?', 'Renew cover for a year?'],
  ['Release to everyone?', 'Email 12,400 customers?'],
  ['Use this route?', 'Send to 12 creators?'],
  ['Submit the revised paper?', 'File with the funder?'],
  ['Publish the collection?', 'Pay for these supplies?'],
  ['Confirm this menu?', 'Book flights and hotel?']
]
function describe(){
  const p=activeProject(), i=p.active, a=p.asks[i], done=p.done[i]
  let detail=cost(a.detail[+done])
  if(project===2 && i===0) detail=artwork()+' / '+(done?'Print ads and video updated':'3 visual routes')
  $('#detail').textContent=detail
  $('#decision').textContent=done?a.route[0][2]:prompts[project][i]
  const btn=answer()
  btn.textContent=done?'Undo':a.act
  btn.classList.toggle('signal',!done)
  const bad=$$('.sample:not([hidden]) .sg input').some(el=>el.getAttribute('aria-invalid')==='true')
  btn.disabled=!done && (bad || (project===4 && i===1 && !(Number(amount())>0)))
  if(btn.disabled)$('#detail').textContent='Check the sheet before continuing.'
}

function display(ripple=false) {
  const p=activeProject(), index=p.active, ask=p.asks[index], done=p.done[index]
  $('#project').textContent=p.name
  $('#threadCount').textContent=p.threads.length+' threads'
  $('#count').textContent=p.done.filter(d=>!d).length
  askButtons.forEach(b=>{b.hidden=+b.dataset.p!==project})
  answers.forEach(b=>{b.hidden=b!==answer()})
  mine(askButtons).forEach((b,i)=>{
    b.setAttribute('aria-pressed',i===index)
    b.textContent=p.asks[i].route[0][0]
    b.classList.toggle('done',p.done[i])
    b.setAttribute('aria-label',b.textContent+(p.done[i]?', completed':', awaiting decision'))
  })
  $$('.sample').forEach(el=>{el.hidden=el.id!=='doc'+project+'-'+index})
  const doc=$('.sample:not([hidden])')
  $$('.sh input',doc).forEach(input=>{input.readOnly=done})
  $$('.kv input',doc).forEach(input=>{input.disabled=done})
  describe()
  route=ask.route.map(([name])=>p.threads.indexOf(name))
  markers.forEach((b,i)=>b.classList.toggle('point',route.includes(i)))
  $('.chain').replaceChildren(...ask.route.map(([label,before,after],i)=>{
    const row=document.createElement('li')
    const b=document.createElement('b')
    b.textContent=label
    const status=document.createElement('span')
    status.textContent=cost(done?after:before)
    if(project===2 && index===0 && done){
      status.textContent=[artwork()+' approved for the campaign',artwork()+' ready in three print sizes','Each video opens on '+artwork()][i]
    }
    row.append(b,status)
    return row
  }))
  const saved=p.inspected
  inspect(!ripple && saved!=null?saved:route[0],true)
  connect()
  rest()
  shared.classList.remove('sent')
  if(ripple){
    animate($('#count'),'selected')
    // Every thread it reaches has it in the same instant, and the whole field turns with them.
    if(done)animate(shared,'sent')
    tell($('#decision').textContent+'. '+$('#detail').textContent+'. '+$('#count').textContent+' Asks remaining. '+$('.chain').innerText)
    if(matchMedia('(max-width:900px)').matches){
      $('.chain').scrollIntoView({block:'center',behavior:reduced.matches?'instant':'smooth'})
    }
  }else animate(doc,'selected')
}
function switchProject(i){
  project=i
  picks.forEach((b,j)=>b.setAttribute('aria-pressed',i===j))
  constellation(activeProject())
  display()
  scope.selectedIndex=i
  dial()
}
picks.forEach((b,i)=>b.onclick=()=>switchProject(i))
// The other Ask opens on its own first thread: the thread looked at under the last Ask is let go.
askButtons.forEach(b=>b.onclick=()=>{const p=activeProject(); p.active=+b.dataset.n; p.inspected=null; display()})
answers.forEach(b=>b.onclick=()=>{
  const p=activeProject()
  p.done[p.active]=!p.done[p.active]
  display(true)
})
$$('[name=kv]').forEach(input=>input.onchange=describe)
let felt=0
$$('.sh').forEach(el=>el.addEventListener('sheet',()=>{
  describe()
  if(el===order) {
    $('.chain li span').textContent=cost(activeProject().asks[1].route[0][1])
    inspect(route[0])
  }
  // The threads it reaches feel a change as it is typed, all at once. A run of keys is one change.
  rest()
  if(Date.now()-felt>900){felt=Date.now();animate(shared,'sync')}
}))

// Left alone, the field goes round the threads that have something to say, one at a time: each is busy with its own work.
// A hand or a keyboard on it ends the round at once; it starts again a while after they have gone.
let turn=-1, resting=0, watched=false
function rest(){ resting=Date.now()+9000 }
new IntersectionObserver(seen=>{watched=seen[0].isIntersecting},{threshold:.3}).observe(shared)
for(const e of ['pointerdown','pointermove','focusin','keydown'])shared.addEventListener(e,rest,{passive:true})
setInterval(()=>{
  if(reduced.matches||!watched||document.hidden||Date.now()<resting||shared.contains(document.activeElement))return
  const named=markers.map((m,i)=>m.classList.contains('named')?i:-1).filter(i=>i>=0)
  if(!named.length)return
  turn=(turn+1)%named.length
  inspect(named[turn])
  animate($('.inspector'),'selected')
},2800)
switchProject(0)
resting=Date.now()+3500
