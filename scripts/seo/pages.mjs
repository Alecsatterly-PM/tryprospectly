// Searchable marketing pages, linked from the site footer. Each page is plain HTML built by
// scripts/seo/build.mjs. Keep claims true to the product: no data-provider names, no margins.
//
// Fields: slug, nav (footer group), navLabel, title (<title>), description (meta), eyebrow, h1,
// lead, sections [{ h2, html }], faq [{ q, a }], related [slugs], type ("page" | "guide"),
// updated (ISO date, for guides and the sitemap).

const PRICES = `<ul>
  <li><b>Starter</b>: $19 for 25 profiles ($0.76 each)</li>
  <li><b>Professional</b>: $69 for 100 profiles ($0.69 each)</li>
  <li><b>Agency</b>: $149 for 250 profiles ($0.60 each)</li>
  <li><b>Power Sourcer</b>: $299 for 500 profiles ($0.60 each)</li>
</ul>`;

export const PAGES = [
  // ---- Product ----------------------------------------------------------------------------
  {
    slug: "ai-candidate-sourcing",
    nav: "Product",
    navLabel: "AI candidate sourcing",
    title: "AI Candidate Sourcing Tool for Recruiters | Prospectly",
    description: "Turn a job req into a ranked shortlist in minutes. Prospectly plans the search, screens every profile against your brief and explains each fit score.",
    eyebrow: "AI candidate sourcing",
    h1: "AI candidate sourcing that explains every match",
    lead: "Prospectly turns a job requisition into a ranked shortlist of people who fit, with a fit score and the reasoning behind it. You only pay for the profiles you decide to unlock.",
    sections: [
      { h2: "What AI sourcing should actually do", html: `<p>Most sourcing tools give you a search box and leave the hard part to you: guessing the job titles people use, deciding who is close enough to the office, and reading hundreds of profiles to find the few who fit. Prospectly does that work the way an experienced recruiter would, then shows its reasoning so you can check it.</p>` },
      { h2: "How it works", html: `<ol>
  <li><b>Bring the req.</b> Pick an open job from your careers site (Greenhouse, Lever, SmartRecruiters, Ashby, Workable or Recruitee), paste any job posting link, or write a brief. Title, location, must-haves and pay are filled in for you.</li>
  <li><b>Prospectly plans the search.</b> It works out the titles real candidates use, the companies and industries that signal the right domain experience, and the towns within commuting distance of each office.</li>
  <li><b>Every profile is screened against your brief.</b> Each person is graded on current title, past roles, location, skills, education, experience and industry, using weights you control.</li>
  <li><b>You review a ranked shortlist.</b> Each candidate has a fit score out of 100, a one-line reason, strengths, and gaps worth asking about. Tap the score to see exactly how it adds up.</li>
</ol>` },
      { h2: "Built for fit, not volume", html: `<ul>
  <li><b>Titles candidates actually use.</b> Internal or made-up titles find almost no one. Prospectly flags them before you search and suggests the titles people really put on their profiles.</li>
  <li><b>Commute-aware search.</b> Search within 10 to 50 miles of the office instead of a whole metro area, across up to five office locations. For remote roles, location stops counting.</li>
  <li><b>Domain experience.</b> When a role needs experience in a specific space, such as payments or HR tech, the search favours people who have worked at companies in that space.</li>
  <li><b>Market insights at no cost.</b> See how many people match, where they work now, typical tenure and skills, and official US salary ranges for the role and metro.</li>
</ul>` },
      { h2: "From shortlist to conversation", html: `<p>Unlock contact details only for the people you want to reach, and only pay when a personal email or mobile number is found. Prospectly drafts first-touch outreach in your own writing style, and you can share a shortlist with a hiring manager so they can mark each candidate Yes, Maybe or No without signing up. Their feedback calibrates the next search.</p>` },
    ],
    faq: [
      { q: "Is AI sourcing a replacement for recruiters?", a: "No. Prospectly does the searching and first-pass screening so recruiters spend their time on judgment and conversations. Every score comes with written reasoning you can check, and you decide who to contact." },
      { q: "How is the fit score calculated?", a: "Each candidate is graded on current title, past titles, location, skills, education, experience and industry. Those grades are combined using weights you control, and a missing must-have costs points. You can open the full breakdown for any candidate." },
      { q: "Do I need a subscription?", a: "No. Searching, screening and market insights are included. You buy profile packages when you need them, with every feature in every package." },
    ],
    related: ["pricing", "linkedin-recruiter-alternative", "guides/how-to-source-candidates"],
  },
  {
    slug: "pricing",
    nav: "Product",
    navLabel: "Pricing",
    title: "Candidate Sourcing Pricing: Pay Per Profile, No Subscription | Prospectly",
    description: "Prospectly pricing: buy candidate profiles from $0.60 each. No seats, contracts or subscription, and every feature in every package.",
    eyebrow: "Pricing",
    h1: "Candidate sourcing pricing: pay per profile",
    lead: "No seat licenses, no annual contract and no feature tiers. Buy a package of profiles when you have roles to fill, and use it at your own pace.",
    sections: [
      { h2: "Packages", html: `${PRICES}<p>All packages include the same functionality. No feature gating, no contracts and no mandatory subscription.</p>` },
      { h2: "What uses a profile, and what is free", html: `<p>A profile is one candidate you unlock. These never use any:</p>
<ul>
  <li>Planning the search and screening every candidate against your brief</li>
  <li>Fit scores, written reasoning, strengths and gaps</li>
  <li>Market insights, including salary ranges</li>
  <li>Anyone already in your library: people you've unlocked before are reused for free in every later search</li>
</ul>
<p>You choose how many new profiles each search may unlock, including zero to search only your library.</p>` },
      { h2: "Contact details", html: `<p>Personal email addresses and mobile numbers are optional extras you unlock per candidate: 1 credit for a personal email and 3 credits for a mobile number. You're only charged for what's found.</p>` },
      { h2: "Why per-profile pricing", html: `<p>Hiring is uneven. A team might open ten roles one quarter and none the next. Seat-based sourcing subscriptions charge the same either way. With Prospectly, cost follows the work: a busy month uses more profiles, a quiet one costs nothing.</p>` },
    ],
    faq: [
      { q: "Do credits expire?", a: "No. Credits don't expire while your account is open, and there's no subscription to cancel." },
      { q: "Is there a free trial?", a: "New accounts get welcome credits to try it. Searching, screening and market insights never use credits, so you can explore before buying a package." },
      { q: "Can my team share a package?", a: "Accounts are for one person. Each recruiter has their own account and library." },
    ],
    related: ["ai-candidate-sourcing", "agency-recruiters", "linkedin-recruiter-alternative"],
  },
  {
    slug: "linkedin-recruiter-alternative",
    nav: "Product",
    navLabel: "LinkedIn Recruiter alternative",
    title: "LinkedIn Recruiter Alternative Without a Seat License | Prospectly",
    description: "Looking for a LinkedIn Recruiter alternative? Prospectly finds and ranks candidates with AI and charges per profile, with no seat license or annual contract.",
    eyebrow: "Compare",
    h1: "A LinkedIn Recruiter alternative that charges per profile",
    lead: "If you source a few roles at a time, a seat-based recruiting subscription can cost more than the hires it helps with. Prospectly gives you AI search and screening, and you pay only for the candidates you unlock.",
    sections: [
      { h2: "How the models differ", html: `<p>Recruiter seat products are generally sold as subscriptions priced per user, often on annual terms, with more capability in higher tiers. You pay for access whether you're hiring that month or not.</p>
<p>Prospectly has no seats and no tiers. Every feature is in every package, and you buy profiles when you need them, from $0.60 each.</p>` },
      { h2: "What you get with Prospectly", html: `<ul>
  <li><b>A search plan, not a keyword box.</b> Prospectly works out the titles candidates really use, domain experience to look for, and a commute radius around each office.</li>
  <li><b>Screening with reasons.</b> Every candidate gets a fit score with the reasoning written out, plus strengths and gaps to ask about.</li>
  <li><b>No paying twice.</b> People you unlock stay in your library and come back free in later searches.</li>
  <li><b>Hiring manager feedback.</b> Share a shortlist with a private link; reviewers vote Yes, Maybe or No without an account.</li>
  <li><b>Your jobs, imported.</b> Start from your careers site on Greenhouse, Lever, SmartRecruiters, Ashby, Workable or Recruitee, or any job link.</li>
</ul>` },
      { h2: "When a seat product may still fit better", html: `<p>If your team sources all day, every day, relies heavily on in-platform messaging, or needs network features tied to a professional social network, a seat license can make sense. Many recruiters use Prospectly alongside other tools: Prospectly to find and rank the right people quickly, and their usual channels to reach out. Each candidate's LinkedIn profile link is included when available, and Prospectly can draft a LinkedIn message for you.</p>` },
      { h2: "Switching is simple", html: `<p>There's nothing to migrate. Create an account, connect your careers site or paste a job link, and run your first search. You only buy a package when you want to unlock profiles.</p>
<p class="muted sm">LinkedIn and LinkedIn Recruiter are trademarks of LinkedIn Corporation. Prospectly is not affiliated with or endorsed by LinkedIn.</p>` },
    ],
    faq: [
      { q: "Can I message candidates on LinkedIn from Prospectly?", a: "Prospectly shows a candidate's LinkedIn profile link when it's available and can draft a LinkedIn message in your writing style. You send it from your own account." },
      { q: "Is Prospectly cheaper than a recruiting seat license?", a: "It depends on how much you source. Prospectly packages start at $19 for 25 profiles with no subscription, so teams that hire in bursts or source a handful of roles at a time usually spend far less." },
    ],
    related: ["pricing", "ai-candidate-sourcing", "guides/boolean-search-vs-ai-sourcing"],
  },

  // ---- Who it's for -------------------------------------------------------------------------
  {
    slug: "agency-recruiters",
    nav: "Who it's for",
    navLabel: "Agency recruiters",
    title: "Candidate Sourcing Tool for Recruitment Agencies | Prospectly",
    description: "Source candidates for every client req without a seat license. Import client job links, get ranked shortlists with reasons, and share them for client feedback.",
    eyebrow: "For agency recruiters",
    h1: "Sourcing for agencies that bill on placements, not seats",
    lead: "Agency work is bursty and client-driven. Prospectly lets you source any client's req in minutes and only pay for the profiles you unlock.",
    sections: [
      { h2: "Start from any client's job", html: `<p>Paste a client's job posting link, or their careers site if it runs on Greenhouse, Lever, SmartRecruiters, Ashby, Workable or Recruitee. Prospectly fills in the brief, flags unusual client titles that candidates don't use, and suggests the ones they do.</p>` },
      { h2: "Shortlists clients can act on", html: `<ul>
  <li><b>Ranked with reasons.</b> Each candidate has a fit score and a written explanation, so you can present a shortlist with confidence.</li>
  <li><b>Client feedback without logins.</b> Share a private link; the hiring manager marks each person Yes, Maybe or No and leaves comments. You get an email when feedback arrives.</li>
  <li><b>Calibrated next search.</b> Client votes feed into how the next search for that job is scored.</li>
  <li><b>Export to CSV</b> for your own ATS or client reports.</li>
</ul>` },
      { h2: "Reuse what you've already unlocked", html: `<p>Every profile you unlock goes into your library. When a similar req comes in from another client, matching people from your library come back free, and only new people use a profile.</p>` },
      { h2: "Pricing that fits agency margins", html: `${PRICES}<p>The Agency and Power Sourcer packages bring profiles down to $0.60 each. Every package has every feature.</p>` },
    ],
    faq: [
      { q: "Can I keep each client's searches separate?", a: "Yes. Each job you source becomes its own job/project with its candidates, notes, brief and market snapshot." },
      { q: "Do clients need an account to give feedback?", a: "No. They open a private link, add their name, and vote or comment on each candidate." },
    ],
    related: ["pricing", "founders-and-hiring-managers", "guides/how-to-source-candidates"],
  },
  {
    slug: "founders-and-hiring-managers",
    nav: "Who it's for",
    navLabel: "Founders & hiring managers",
    title: "Find Candidates Without a Recruiter: Sourcing for Founders | Prospectly",
    description: "Hiring without a recruiting team? Describe the role and Prospectly finds, screens and ranks candidates, then drafts outreach. Pay only per profile.",
    eyebrow: "For founders and hiring managers",
    h1: "Find great candidates without a recruiting team",
    lead: "You know what the role needs. Prospectly does the sourcing: it turns your description into a search, screens the candidates and explains who fits and why.",
    sections: [
      { h2: "Describe the role in plain language", html: `<p>Write what the person will own, who they'll work with and what success looks like, or paste an existing job post. Prospectly fills in the title, location, experience and must-haves, and points out titles that candidates are unlikely to use.</p>` },
      { h2: "A shortlist you can trust", html: `<p>Every candidate is scored against your requirements, with the reasoning in plain English, their strengths, and the gaps worth asking about in a first call. You can adjust what matters most, such as current title or location, and the ranking follows.</p>` },
      { h2: "Reach out in your own voice", html: `<p>Unlock a personal email or mobile number when you're ready to reach someone, and Prospectly drafts a short, specific first message. It learns how you write from the messages you edit, so drafts sound like you, not a template.</p>` },
      { h2: "Bring your co-founder or team in", html: `<p>Share a shortlist with a private link. Teammates vote Yes, Maybe or No and comment without creating an account, and their feedback shapes the next search.</p>` },
    ],
    faq: [
      { q: "How long does a search take?", a: "Usually a few minutes from brief to ranked shortlist, depending on how many candidates are screened." },
      { q: "What does it cost to hire one person?", a: "Packages start at $19 for 25 profiles. Searching, screening and market insights don't use any, so you can explore the market before unlocking anyone." },
    ],
    related: ["ai-candidate-sourcing", "pricing", "guides/job-title-variations"],
  },
  {
    slug: "healthcare-recruiting",
    nav: "Who it's for",
    navLabel: "Healthcare recruiting",
    title: "Healthcare & Nurse Sourcing With License Checks | Prospectly",
    description: "Source nurses, NPs, physicians and allied health professionals with license badges from the federal NPI registry and the Texas Board of Nursing.",
    eyebrow: "For healthcare recruiting",
    h1: "Healthcare sourcing with license checks built in",
    lead: "Clinical roles need licensed people near the facility. Prospectly searches the federal provider registry alongside professional profiles and shows each candidate's license on the shortlist.",
    sections: [
      { h2: "Licensed clinicians near your facility", html: `<p>For clinical roles, Prospectly searches the federal NPI registry (NPPES) by specialty within commuting distance of each location. That covers nurse practitioners, physicians, physician assistants, CRNAs, therapists, pharmacists and other providers who bill insurance, matched on where they actually practise.</p>` },
      { h2: "Registered nurses in Texas", html: `<p>For nursing roles in Texas, Prospectly also searches the Texas Board of Nursing's roster of current RN licenses. Nurses who live in counties within commuting distance are matched by specialty, such as ICU or emergency care, and show their employer as reported to the board, practice setting, nursing school and years since graduating.</p>` },
      { h2: "A license badge on every match", html: `<ul>
  <li><b>Licensed NP · MA</b> or <b>Licensed RN · TX</b> badges appear next to each name.</li>
  <li>The full profile shows specialty, state license numbers and the practice location.</li>
  <li>Texas RN licenses show current status, expiry date and whether any board action is on record.</li>
  <li>Candidates found through regular profile search get a badge too when the registry has exactly one matching clinician.</li>
</ul>
<p>Always confirm a license is current with the state board before an offer. Prospectly links to the official record.</p>` },
      { h2: "Scored on what matters clinically", html: `<p>Candidates are graded on credential, specialty and practice location against your brief, with the reasoning written out. Share the shortlist with a nurse manager or medical director for Yes, Maybe or No feedback, no login needed.</p>` },
    ],
    faq: [
      { q: "Which states have RN roster search?", a: "Texas today. The federal NPI registry covers licensed clinicians who bill insurance in every state, including most nurse practitioners and physicians." },
      { q: "Does the badge prove a license is active?", a: "Texas Board of Nursing data shows current license status. The federal NPI registry shows license numbers but not whether a license is currently active, so confirm with the state board before an offer." },
    ],
    related: ["ai-candidate-sourcing", "guides/how-to-source-candidates", "pricing"],
  },

  // ---- Guides ------------------------------------------------------------------------------
  {
    slug: "guides/how-to-source-candidates",
    type: "guide",
    updated: "2026-11-30",
    nav: "Guides",
    navLabel: "How to source candidates",
    title: "How to Source Candidates: A Practical Guide for Recruiters (2026)",
    description: "A step-by-step guide to sourcing candidates: writing the brief, choosing real job titles, setting location, screening for fit and writing outreach people reply to.",
    eyebrow: "Guide",
    h1: "How to source candidates: a practical guide",
    lead: "Good sourcing is mostly decided before the first search runs. This guide walks through the steps experienced recruiters use to go from a job req to a shortlist of people worth calling.",
    sections: [
      { h2: "1. Rewrite the req as a brief", html: `<p>Job descriptions are written to attract applicants, not to find people. Before searching, reduce the req to what actually decides fit: the scope of the work, two to four real must-haves, the nice-to-haves, the level, and where the person needs to be. Everything else is noise in a search.</p>` },
      { h2: "2. Search for the titles people actually use", html: `<p>Internal titles like "Talent Experience Partner II" match almost nobody, because candidates describe themselves in common market terms. List the three to six titles a strong candidate is likely to hold today, including adjacent ones. See our guide to <a href="/guides/job-title-variations">job title variations</a>.</p>` },
      { h2: "3. Look for domain experience through companies", html: `<p>Self-reported skills are patchy and industries are often generic: a payments startup may be tagged as "software". Where someone has worked is a stronger signal. Build a list of the companies that define the domain, including mid-size and niche players, not just the leaders.</p>` },
      { h2: "4. Be precise about location", html: `<p>A metro area is much wider than a commute. For on-site and hybrid roles, think in miles from the office and include the smaller towns people list as home. For several offices, search around each one. For remote roles, limit by country or time zone only if it matters.</p>` },
      { h2: "5. Screen against the brief, not the keywords", html: `<p>Read each profile against the brief: is their current role the same job at the right level? Does their trajectory point toward this role? Are the must-haves evidenced or just listed? Note one strength and one gap for each person. That note becomes your first call agenda.</p>` },
      { h2: "6. Rank, then contact the top of the list", html: `<p>Rank by fit, not by how fast you found someone. Contact the strongest five to ten people first, and keep the rest as a second wave. Share the shortlist with the hiring manager early; their reactions to the first few profiles will sharpen everything after.</p>` },
      { h2: "7. Write outreach that earns a reply", html: `<p>Open with the specific reason this person stood out, say what the role is in one sentence, and end with one easy ask, like a 15-minute call. Skip hype and templates. Short, specific messages in your own voice get more replies.</p>` },
      { h2: "Doing this faster", html: `<p>Prospectly automates steps 2 to 6: it plans the titles, domain companies and commute radius, screens every profile against your brief, and gives you a ranked shortlist with the reasoning, strengths and gaps for each person.</p>` },
    ],
    faq: [
      { q: "How many candidates should I contact per role?", a: "It depends on the market, but starting with your strongest five to ten and widening based on response rates and hiring manager feedback keeps quality high." },
      { q: "What's the most common sourcing mistake?", a: "Searching with the internal job title. Candidates use market titles, so a search on an unusual internal title can miss most of the people who fit." },
    ],
    related: ["guides/job-title-variations", "guides/boolean-search-vs-ai-sourcing", "ai-candidate-sourcing"],
  },
  {
    slug: "guides/job-title-variations",
    type: "guide",
    updated: "2026-11-30",
    nav: "Guides",
    navLabel: "Job title variations",
    title: "Job Title Variations: Why Internal Titles Find No Candidates",
    description: "Internal and made-up job titles hide great candidates. How to find the titles people actually use, with examples for common roles and a checklist.",
    eyebrow: "Guide",
    h1: "Job title variations: search the titles candidates actually use",
    lead: "The fastest way to miss great candidates is to search for the title on the req. Here's how to translate an internal title into the titles people put on their profiles.",
    sections: [
      { h2: "Why internal titles fail", html: `<p>Companies invent titles for levelling, branding or org design: "Customer Happiness Hero", "Member of Technical Staff", "Talent Experience Partner". Candidates rarely use them, so a search on the exact title returns a handful of people, often only current employees of that one company.</p>` },
      { h2: "How to find the right variations", html: `<ol>
  <li><b>Start from the work, not the title.</b> What will this person own day to day, and at what level?</li>
  <li><b>List the common market title</b> for that work, such as Product Designer, Account Executive or Site Reliability Engineer.</li>
  <li><b>Add seniority variants</b> (Senior, Staff, Lead, Principal) that match the level.</li>
  <li><b>Add adjacent titles</b> a strong candidate could hold today: a Product Designer may be a UX Designer or Interaction Designer.</li>
  <li><b>Remove titles that bring in the wrong people</b>, like "Designer" alone for a product role.</li>
</ol>` },
      { h2: "Examples", html: `<ul>
  <li><b>Talent Experience Partner</b> → Recruiter, Senior Recruiter, Talent Acquisition Partner, Technical Recruiter</li>
  <li><b>Member of Technical Staff</b> → Software Engineer, Senior Software Engineer, Backend Engineer, Staff Engineer</li>
  <li><b>Customer Happiness Hero</b> → Customer Support Specialist, Customer Success Associate, Support Engineer</li>
  <li><b>Growth Ninja</b> → Growth Marketing Manager, Performance Marketing Manager, Lifecycle Marketing Manager</li>
</ul>` },
      { h2: "Checklist before you search", html: `<ul>
  <li>Would a strong candidate describe themselves with this exact title?</li>
  <li>Does the title match the level, not just the function?</li>
  <li>Have you included the two or three closest adjacent titles?</li>
  <li>Have you excluded titles that are too broad?</li>
</ul>
<p>Prospectly checks the title as you type: if few people use it, it suggests the standard titles candidates use, with how many profiles carry each.</p>` },
    ],
    faq: [
      { q: "How many title variations should I search?", a: "Usually three to six: the core market title, its seniority variants and the closest adjacent titles. More than that tends to bring in the wrong people." },
    ],
    related: ["guides/how-to-source-candidates", "guides/boolean-search-vs-ai-sourcing", "founders-and-hiring-managers"],
  },
  {
    slug: "guides/boolean-search-vs-ai-sourcing",
    type: "guide",
    updated: "2026-11-30",
    nav: "Guides",
    navLabel: "Boolean search vs AI sourcing",
    title: "Boolean Search vs AI Sourcing: Which Finds Better Candidates?",
    description: "Boolean strings give control but miss people who describe themselves differently. How AI sourcing compares, where each works best, and how to combine them.",
    eyebrow: "Guide",
    h1: "Boolean search vs AI sourcing",
    lead: "Boolean strings have been the recruiter's power tool for decades. AI sourcing changes what you search for and how results are judged. Here's an honest comparison.",
    sections: [
      { h2: "What Boolean search does well", html: `<p>Boolean search (AND, OR, NOT, quotes and brackets) gives precise control. It's transparent: you know exactly why a profile matched. For narrow, well-defined skills and titles, a good string is hard to beat.</p>` },
      { h2: "Where Boolean falls short", html: `<ul>
  <li><b>It matches words, not fit.</b> A profile that mentions "Python" once ranks the same as one built on it.</li>
  <li><b>It misses different wording.</b> People who describe the same work differently are excluded unless you anticipated every variation.</li>
  <li><b>Strings get long and fragile.</b> Adding locations, titles and exclusions quickly becomes hard to maintain.</li>
  <li><b>Results aren't ranked by fit.</b> You still read every profile to decide who is worth contacting.</li>
</ul>` },
      { h2: "What AI sourcing adds", html: `<p>AI sourcing starts from the role, not a string. It works out the titles, domain companies and locations to search, then reads each profile against the brief and ranks people by how well they fit, with reasons. The best tools show their reasoning so you can check it, rather than asking you to trust a black box.</p>` },
      { h2: "Using both", html: `<p>Many recruiters use AI sourcing to build a strong first shortlist quickly, then use targeted Boolean searches for edge cases, such as a rare certification. The two approaches work well together: AI for breadth and ranking, Boolean for precision.</p>` },
      { h2: "How Prospectly approaches it", html: `<p>Prospectly plans the search like an experienced recruiter, screens every profile against your brief and explains each fit score. You control what matters most, such as current title, location or skills, and see exactly how each score adds up.</p>` },
    ],
    faq: [
      { q: "Is Boolean search still worth learning?", a: "Yes. It's useful for precise edge cases and in tools without AI. But for most roles, starting from a well-planned AI search and checking its reasoning is faster." },
    ],
    related: ["guides/how-to-source-candidates", "ai-candidate-sourcing", "linkedin-recruiter-alternative"],
  },
];
