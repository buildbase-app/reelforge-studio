/**
 * Voice-over lines for the showcase reels (`pnpm gallery render --voice`).
 * One short narration per reel, spoken by the TTS provider through the
 * studio's `generate_voice` tool and mixed over the (ducked) music bed.
 *
 * Rules: say what is on screen, in the same order, with the same names and
 * numbers; stay inside the reel (about 2.4 words a second, with a breath at
 * the start); everything fictional stays fictional. `null` means the reel is
 * a music piece (lyric video, visualiser) and is left without narration.
 */
export const VOICE: Record<string, string | null> = {
  // product launch
  'lumen-desk-lamp-launch': 'Your desk, finally lit right. Meet Lumen. It follows the sun: crisp and cool in the morning, warm and low by evening, from sixty-five hundred down to twenty-seven hundred kelvin. Seventy-two hours cordless on one charge, and it charges over USB-C. Lumen. Pre-order now.',
  'aero-headphones-reveal': 'Less noise. More you. This is Aero. It hears the room around you and plays it back inverted, so the noise cancels out. Forty hours on one charge, and ten minutes plugged in buys five more. Two hundred and fifty grams of recycled aluminium, in graphite or silver. Aero. Hear what matters.',
  'tide-water-bottle-drop': 'Tide keeps your drink cold for a whole day. Ninety percent recycled steel, and it fits every cup holder. It drops Friday at nine.',
  'pulse-smartwatch-launch': 'Train smarter, not longer. Pulse is the coach on your wrist, with GPS and heart rate. Seven days between charges. Pre-order today.',
  'orbit-api-launch': 'Introducing Orbit. One API for every tool. Connect your CRM in one call, and go from sign-up to first sync in about five minutes. Orbit is live.',
  'nest-planter-launch': 'Plants that water themselves. Fill the reservoir, the roots drink what they need, and you top up every three weeks. Nest. Green, without the guilt.',

  // SaaS feature demo
  'fieldnote-one-click-publish': 'Stop copy-pasting the same post four times. Fieldnote now publishes everywhere. Write it once, press Publish, and it goes out to your blog, your newsletter and two social channels in one go. That gives a writer about three hours back each week. Fieldnote. Write once, publish everywhere.',
  'ledgerly-auto-categorise': 'Receipts in, books done. Ledgerly sorts every transaction into a category for you, learns from twenty examples, and flags anything it is unsure about.',
  'standup-bot-chat-demo': 'Standups, minus the meeting. Daybreak asks each teammate at nine, posts one summary, and nudges blockers. Get your mornings back.',
  'beacon-uptime-dashboard': 'Ninety-nine point nine eight percent uptime, in every region, for ninety days. That\'s Beacon. Response times fell from four twenty to one eighty milliseconds. And when something breaks, the alert reaches you in ten seconds: push, webhook, on-call or your status page.',
  'canvasly-templates-feature': 'Blank page? Never again. Canvasly Templates gives you socials, decks and posters to start from. Over twelve hundred at launch. Design faster.',
  'inboxzero-triage-feature': 'Two hundred unread, everything urgent? Sift triages your inbox, so only six need you. Turn it on in Settings, pick what matters, and relax.',

  // app store promo
  'pocket-budget-app-promo': 'Know where your money goes. Pocket is the calm budget app. Every account syncs in an instant, your data stays private, and goals keep you on track. One example user saved three hundred and twelve dollars in the first month. Pocket. Free on iOS and Android.',
  'habitloop-app-promo': 'Tiny habits, big streaks. Habitloop keeps it simple: two-tap check-ins, gentle reminders, never guilt, and widgets on your home screen.',
  'nightdrive-music-app': 'Music for the long way home. Nightdrive plays lossless on every plan, offline, with lyrics. Turn it up. Free for thirty days.',
  'wayfind-maps-app': 'Walk it like a local. Wayfind picks quieter streets, step-free routes and shade on hot days. Get lost less. Download free.',
  'threadly-shop-app': 'Bags with a second life. The Threadly everyday tote is recycled canvas, forty-nine dollars, with lifetime repairs. Shop the collection in the app.',

  // e-commerce / sale
  'weekend-sale-countdown': 'The weekend sale is on. Thirty percent off every mug, bowl and vase at Kiln and Co. It ends Sunday night.',
  'coffee-subscription-offer': 'Fresh beans, every other Monday. Pick your roast, light, medium or dark. Roastbox is eighteen dollars a bag, and your first bag is on us.',
  'sneaker-drop-hype': 'Stride zero one. Drops Friday at ten. Three hundred pairs from Kerb, numbered, and no restock. Once they\'re gone, they\'re gone. Set your alarm.',
  // hiring
  'northloop-designer-hiring': 'Northloop is hiring a senior product designer, remote in Europe, on a four-day week. Own the mobile app, run research every month, and grow our design system.',
  'kitchen-team-hiring': 'Olive Room is hiring a line cook. Staff meals, paid training and shared tips. Tuesday to Saturday evenings, and Mondays always off. Come cook with us.',
  'backend-engineer-hiring': 'Relay is hiring a senior backend engineer, remote, on TypeScript and Postgres. Intro call, a short paid take-home, then meet the team.',

  // changelog
  'fieldnote-changelog-3-2': 'Fieldnote three point two is here: dark mode everywhere, search twice as fast, and a cleaner toolbar. Thanks for six hundred bug reports. Update now.',
  'beacon-changelog-april': 'New in Beacon: status pages on your own domain, webhook retries, and checks from twelve regions. Thousands of checks, every minute.',
  'pocket-changelog-widgets': 'Your budget, on your home screen. Pocket five adds widgets, bigger numbers and faster bank sync. Update today, free for everyone.',

  // comparison
  'manual-vs-agent-editing': 'Editing a reel by hand, or with an agent? By hand, you drag every cut on a timeline. The agent writes the scene file and renders it: repeatable, on brand, and a batch of twenty at once. Forty-five minutes a reel by hand, about six with the agent. Let the agent do the timeline.',
  'rent-vs-buy-comparison': 'Rent or own your software? Renting costs less up front, but a forty-dollar plan adds up after two years. It depends on how long you will use it.',
  'espresso-vs-pourover': 'Espresso or pour-over? Espresso is fast: about twenty-five seconds a shot. Pour-over takes four minutes, with cheaper gear and a bright, clear taste.',

  // before / after
  'living-room-refresh': 'Same room, new light. A weekend refresh by Hearth. Before: one ceiling light and bare walls. After: three warm lamps, plants and texture. Steal these tips: light at three heights, warm bulbs around twenty-seven hundred kelvin, and one big plant.',
  'dashboard-redesign': 'Fourteen charts became four key numbers. Details are one click away, and it reads on a phone. Less on screen, more understood.',
  'sales-growth-before-after': 'Six months, two stories. Flat weekends turned into selling out by noon: two and a half times the loaves. Small shop, big glow-up.',

  // quote cards
  'quote-card-studio-producer': 'We plan on Monday and post all week. The agent does the timeline. That is twenty reels a week, from one producer.',
  'quote-card-founder': 'Ship the small thing. Then ship it again tomorrow. Placeholder Labs: small teams, shipping daily.',
  'quote-card-coach': 'Easy days easy. Hard days hard. Most people get both wrong. About eighty percent of your runs should feel easy.',
  'quote-card-teacher': 'The best question in my class is: what if we tried it? Stay curious. Ask one more question today.',

  // data stories
  'remote-work-data-story': 'Where does your week go? In this sample week, meetings take fourteen hours. Focused work gets eleven, email and chat nine, and admin six. That puts meetings at thirty-five percent of a forty-hour week. The takeaway: guard two mornings a week, and book them like meetings.',
  'city-cycling-growth': 'In Riverton, daily bike trips grew after the new lanes opened: one hundred forty-two percent more in four years, led by the Old Town.',
  'renewables-share-story': 'Where does power come from? In this sample mix, fifty-eight percent is renewable, and wind is now the biggest single source.',
  'coffee-price-index': 'A flat white now costs four twenty, up fifty percent in eight years. Home brew is looking good.',
  'screen-time-weekly': 'Social apps take nine hours a week, and the phone comes out ninety-six times a day. Cut it back: grey-scale at night, and charge it outside the bedroom.',
  'election-turnout-explainer': 'In this fictional town, turnout rose with age, and sixty-one percent voted overall. Every vote moves the line. Check your registration.',

  // explainers
  'how-solar-panels-work': 'How does a solar panel work? Light hits the silicon. Each photon carries a little energy, enough to knock an electron loose. An electric field inside the cell pushes the free electrons one way, and wires carry that current out to your home. Sunlight in, power out.',
  'why-the-sky-is-blue': 'Why is the sky blue? Air scatters short blue waves the most, so blue reaches you from all over the sky. Sunsets are red for the same reason.',
  'compound-interest-explainer': 'A thousand dollars at seven percent a year. After ten years, it\'s almost two thousand. Why? You earn interest on your interest, so every year\'s slice is bigger than the last. Time matters more than the rate. Start small. Start early. Education only, not financial advice.',
  'how-vaccines-train-immunity': 'How does your body learn to fight? Cells spot something new, build matching antibodies, and memory cells remember it, so the second time is faster.',
  'what-is-an-api': 'What is an API? Think of a restaurant. You read the menu, the waiter takes your order, and the kitchen makes it. An API is a menu for software.',
  'how-to-read-a-chart': 'This chart looks dramatic, but the axis is zoomed. Three checks: where the axis starts, what time range is shown, and who made the data.',

  // money tips
  'emergency-fund-tip': 'Build a cushion of three to six months of essential expenses. Automate a small transfer on payday, keep it separate, and refill it after you use it.',
  'fifty-thirty-twenty-budget': 'The fifty thirty twenty rule: half for needs, thirty percent for wants, and twenty for savings. On three thousand a month, that is six hundred saved.',
  'subscription-audit-tip': 'Three renewals, six hundred and fifty-nine dollars a year. Audit in ten minutes: list every renewal, cancel what you never open, and set reminders for trials.',
  'index-funds-basics': 'What is an index fund? A fund that buys a whole market, with low fees and risk spread across many companies. Read the fee before the fund.',
  'pay-yourself-first': 'Pay yourself first. Move ten percent on payday, before you spend anything. That is thirty-six hundred dollars a year.',

  // coding tips
  'typescript-satisfies-tip': 'Stop widening your types. Write the routes object, then add satisfies Record of string to Route at the end. TypeScript checks the shape, like an annotation would, but it keeps the exact keys and literal types. So routes dot docs dot path stays typed, and typos get caught.',
  'git-undo-last-commit': 'To undo your last commit but keep the changes, use git reset soft. Never reset hard on shared work. Already pushed? Use git revert.',
  'css-container-queries': 'Style by container, not by page. Container queries help when a component lives in many layouts, and sidebars and grids resize it.',
  'python-list-comprehension': 'Four lines of loop become one list comprehension. But if it needs two lines, use a loop. Readable beats clever.',
  'sql-index-tip': 'Index the column you filter by. In this test, the query went from eight hundred forty milliseconds to three. Explain before you optimise.',
  'regex-email-warning': 'Please do not validate email with a giant regex. Check for an at sign, send a confirmation link, and let the inbox decide.',
  'debounce-in-six-lines': 'Debounce in six lines of code. Use it for search boxes, window resizing and autosave.',

  // tutorials
  'tutorial-brand-theme': 'Your brand on every reel, in three calls. List the themes, set the theme with your colours, then render. Same reel, your colours.',
  'tutorial-pour-over': 'Use one gram of coffee to sixteen of water. Bloom for thirty seconds. Pour in slow circles, then wait. Done at about three minutes.',
  'tutorial-password-manager': 'One password to rule them all. Pick a manager with a long passphrase, save your logins, and replace reused passwords first. Then turn on two-factor.',
  'tutorial-plant-propagation': 'Cut a pothos below a node and put it in water. Roots appear in two to four weeks, then pot it. Change the water every week.',

  // podcast clips: the voice says the quote on screen
  'podcast-build-notes-ep42': 'Ship the smallest thing that teaches you something real. Then do it again tomorrow. Build Notes. New episodes every Tuesday.',
  'podcast-slow-money-clip': 'The boring plan you actually stick to beats the perfect plan you quit in March.',
  'podcast-design-talk': 'Most people never change a setting, so the default is the design. Make the safe choice the easy one.',
  'podcast-founder-stories': 'Your first ten customers come from conversations, not campaigns.',

  // recipes
  'ten-minute-miso-ramen': 'Miso ramen, ten minutes, start to slurp. Bring two cups of stock to a simmer, then whisk in a spoon of miso. Drop in the noodles for three minutes, no more. Top it with a soft egg, nori, scallions, sesame and a swirl of chilli oil. Ten-minute miso ramen.',
  'green-goddess-salad': 'Green goddess salad. Blend herbs, yoghurt and lemon, loosen it with water, season, and toss. Fifteen minutes, start to plate.',
  'sheet-pan-tacos': 'Sheet-pan tacos. Beans, peppers and corn roast at two twenty. Flip the pan at ten minutes. Taco night, sorted, with one pan to wash.',
  'overnight-oats': 'Overnight oats take five minutes. Try berry, tropical, or your own mix. Breakfast, done last night, and it keeps three days in the fridge.',
  'lemon-pasta-recipe': 'Lemon butter pasta in twelve minutes. Boil the pasta, melt butter with zest, and toss with pasta water. Save a cup: it makes the sauce silky.',

  // fitness
  'air-squat-form-tip': 'Squat better with three cues. One: feet shoulder-width apart. Two: knees track over your toes. Three: chest up, and sit back. Now twenty slow reps, three seconds down each time. Again tomorrow.',
  'hiit-interval-timer': 'A twenty-minute HIIT: warm up, then forty seconds on, twenty off. Land softly. No equipment needed.',
  'running-zone-two': 'Run slower to get faster. In zone two you can talk in full sentences. Keep about eighty percent of your week easy.',
  'desk-stretch-break': 'Time for a desk break. Five neck rolls each way. Shoulder shrugs, up for three, down for three. Then hold each hip flexor for thirty seconds.',
  'pushup-progression': 'Your first push-up in four weeks: wall, table, then knees. By week four, ten full push-ups. Keep your body in one line.',

  // travel
  'coastal-road-trip': 'Five days on the coast road. Four hundred and twelve kilometres, from Harbor Bay to Sandpoint. Days one and two, the markets of Harbor Bay. Day three, a hike along the cliffs. Days four and five, slow sunsets in Sandpoint. A fictional route, and real wanderlust.',
  'city-weekend-guide': 'Forty-eight hours in Lindenport. Nine kilometres on foot, from the station to the night pier. Canal coffee, golden hour, and about one eighty for the weekend.',
  'packing-light-checklist': 'One week, one bag. Three tops, two bottoms, layers not coats, and one pair of good shoes. Travel light, travel far.',
  'island-hopping-plan': 'Island season. Four islands, a hundred eighty-six kilometres by ferry, from Pell to Ithen in one week.',
  'mountain-hut-trek': 'Three days, three huts, thirty-eight kilometres to the summit, and over two thousand metres climbed. Pack a rain shell, a head torch, and cash for the huts.',

  // real estate
  'sunny-loft-listing': 'Light from three sides. This sunny riverside loft sits on the top floor, with two bedrooms, one bath and seventy-eight square metres, asking four hundred and twenty thousand. South-facing, a nine square metre balcony, and the river five minutes away. Book a viewing. Open house on Saturday.',
  'family-home-listing': 'A garden family home with four beds and two baths. The school is six minutes away, and the centre eighteen by train. Open house this Sunday.',
  'studio-apartment-rent': 'A compact, clever city studio: thirteen fifty a month, bills included, furnished. Apply in two minutes.',
  'market-report-housing': 'This month, the median price is up eight percent year on year. Homes sell in twenty-three days, and flats lead the sales.',

  // events
  'night-market-event': 'Food. Music. Lights. The night market opens Friday at seven, on Pier Four. Stalls open at seven, the live band starts at eight thirty, and the lantern walk sets off at ten. Doors open in six days. See you there.',
  'dev-conference-countdown': 'ShipConf: two days of shipping, June twelfth and thirteenth. Talks on agents, security and data. Early bird ends soon.',
  'charity-run-event': 'Walk, jog or run five K for the library. A park loop, and seventy-two percent of the goal raised so far. Every step funds a book.',
  'album-release-countdown': 'Afterglow, the new album from Low Tide. Four songs on side A. Out in three days. Pre-save now.',
  'workshop-webinar-promo': 'A free online workshop: better docs. Learn structure that scales, writing for scanning, and examples first. For engineers, PMs and founders.',

  // motivation
  'start-before-ready': 'Start before you are ready. Momentum beats motivation. Do the first five minutes.',
  'small-steps-daily': 'One percent a day makes you thirty-seven times better in a year. Small steps, every day. Start today.',
  'rest-is-productive': 'Rest is productive. Today, try a walk without your phone, lunch away from the desk, and stopping on time. Recharge counts.',
  'done-beats-perfect': 'Done beats perfect. Version one is a conversation, not a verdict. Ship it today.',
  'monday-reset': 'Reset your week in fifteen minutes, before email. Clear the desk, pick three priorities, and block focus time. Plan it. Then go.',

  // flagship stories: their captions are timed into the scene itself, so a voice
  // would need its own timing pass; music only until then
  'how-a-mechanical-watch-works': null,
  'how-a-plane-flies': null,
  'how-a-rocket-reaches-orbit': null,
  'how-small-is-earth': null,
  'your-heart-never-stops': null,

  // music pieces: no narration
  'kinetic-lyric-run-all-night': null,
  'kinetic-lyric-slow-burn': null,
  'beat-drop-visualizer': null,
  'playlist-of-the-week': 'Five for Friday on Radio Lo. Forty-five minutes of lo-fi for focus. Press play.',
  'concert-setlist': 'Low Tide, live. From Northern Lights to the Harbor Song encore. Thank you, Harbor.',

  // sports
  'harbor-fc-match-recap': 'Full time. Harbor FC three, Ridge United one. A header from a corner after twelve minutes. Ridge hit back from the spot, then a strike from thirty metres and a late counter sealed it. Fifty-eight percent of the ball. Player of the match: number nine, two goals.',
  'basketball-season-stats': 'Twenty-seven points a game, a career high, and more than double the league average. MVP season?',
  'marathon-splits': 'Each five K got faster, for a three thirty-eight finish. The tip: run the second half faster. That is a negative split.',
  'cycling-tour-stage': 'Stage seven: one hundred sixty-eight kilometres and thirty-nine hundred metres of climbing. Watch for attacks on the final climb and crosswinds by the lake.',

  // listicles
  'top-five-focus-tips': 'Five focus tips. Five: phone in another room. Four: one tab at a time. Three: twenty-five minutes, then a break. Two: write the next step. One: start with the hard part.',
  'three-books-to-read': 'Three books for this year: an old classic, one far from your field, and a life story. Twelve a year is just one a month.',
  'five-free-dev-tools': 'Five habits of calm developers. Read the whole error. Keep pull requests small. And write down why, not just what. Future you says thanks.',
  'weekend-ideas-countdown': 'Cheap weekend ideas: a sunrise hike, a library day, a picnic. The group chat says yes. Go outside.',

  // wellbeing / community
  'box-breathing-guide': 'Breathe with me. In for four. Hold for four. Out for four, and hold for four. Shoulders down.',
  'community-garden-signup': 'Grow food with your neighbours. Elm Street Garden has twelve plots left, with shared tools and Saturday workshops. Sign up at the library.',
  'digital-detox-weekend': 'Forty-two notifications, or only people? This weekend, turn notifications off, move apps off the home screen, and keep a paper book by the bed. Bored is good.',
  'volunteer-drive': 'Last year, volunteers gave thirty-two hundred hours. Pick a role: sorting, delivery, or welcoming. Two hours changes a week at Harbor Food Bank.',

  // RenderWeld showcases
  'generative-brand-loop': 'Every frame is code: canvas, CSS and SVG, seeked frame by frame and rendered locally.',
  'four-engines-one-timeline': 'Four engines, one timeline. This title is Remotion, this list is Motion Canvas, then HTML, then HyperFrames, all rendered on your machine.',
  'midnight-theme-showcase': 'The built-in Midnight theme. The same tokens drive HTML and HyperFrames. One theme, every engine.',
  'default-theme-showcase': 'The default theme, with every built-in template: Remotion, Motion Canvas, HTML and HyperFrames. Your turn.',
  'colour-palette-tour': 'Your brand in four lines: set a base theme and an accent colour inline. Colours, font and motion follow everywhere, with no theme to create.',
};
