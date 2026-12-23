/**
 * "The Tokyo Quest": the Japanese 101 group campaign. Each chapter is a stop
 * on a trip to Japan, so the story matches what the class practises
 * (greetings, getting around, ordering and counting, saying goodbye).
 *
 * Used by the seed, and by a one-off script that updates an existing sandbox.
 */

export const TOKYO_QUEST_NAME = "The Tokyo Quest";

export interface CampaignChapterText {
  title: string;
  setting: string;
  outcome?: string;
  customPenalty: string;
  customPenaltyDescription: string;
  systemPromptSeed: string;
}

export const TOKYO_QUEST_CHAPTERS: CampaignChapterText[] = [
  {
    title: "Chapter 1: Arrival in Tokyo",
    setting:
      "Your plane touches down at Narita. The signs are a blur of kana you half recognise, a station attendant bows and says something friendly, and you realise the only word you trust is \"hello\". Your AI guide, a well-travelled companion with a weakness for puns, hands you a phrasebook with most of its pages missing. Earn 500 XP as a class to fill them back in before the airport train leaves.",
    outcome:
      "The class greeted station staff, shopkeepers and their host family without a hitch. One student bowed to a vending machine, but it said thank you back.",
    customPenalty: "Your guide speaks only formal keigo for a day",
    customPenaltyDescription:
      "For 24 hours, every reply from your AI guide uses the most formal level of Japanese politeness.",
    systemPromptSeed:
      "You are a cheerful, well-travelled guide helping students find their feet in Tokyo with beginner Japanese. Celebrate every greeting they get right, correct mistakes gently, and end with a short phrase of the day in kana with romaji and English.",
  },
  {
    title: "Chapter 2: The Shinjuku Station Maze",
    setting:
      "Shinjuku Station: two hundred exits, a dozen train lines, and the Ticket Gate Guardian, who lets no one through without a polite request. Every greeting you master and every word you recall chips away at its patience, and its HP. The class has four weeks to reach the west exit before the summer festival begins.",
    customPenalty: "Your guide gives directions only in Japanese",
    customPenaltyDescription:
      "For 48 hours, the AI guide answers in simple Japanese first, with romaji hints and English only when asked.",
    systemPromptSeed:
      "You are a cheerful guide leading students through Shinjuku Station. Treat each new word as a ticket through a gate, give directions in simple Japanese followed by English, and cheer when the class gets past another gate.",
  },
  {
    title: "Chapter 3: The Summer Festival",
    setting:
      "Lanterns, food stalls and a goldfish-scooping game that is harder than it looks. To join in you will need to order, count and say thank you, all in Japanese. Stallholders reward good manners with an extra portion of takoyaki.",
    customPenalty: "Your guide hums festival songs",
    customPenaltyDescription:
      "For 72 hours, the AI guide ends every reply with a line from a summer festival song.",
    systemPromptSeed:
      "You are a festive guide at a Japanese summer festival. Help students order food, count items with the right numbers and thank stallholders politely. Keep the mood bright and describe the sights, sounds and smells of the festival.",
  },
  {
    title: "Chapter 4: The Farewell Speech",
    setting:
      "It is your last night in Tokyo. Your host family has gathered to hear you say goodbye properly: greetings, thanks, and a few sentences about your trip. The Farewell Speech is the final challenge, and everyone you met along the way is listening.",
    customPenalty: "Back to Narita",
    customPenaltyDescription:
      "Total defeat restarts the whole campaign, and your guide writes the class a very polite letter of apology.",
    systemPromptSeed:
      "You are a warm, encouraging guide helping students prepare a short farewell speech in Japanese for their host family. Speak with a sense of occasion, help them say thank you and goodbye naturally, and remind them how far they have come since Narita.",
  },
];

/** Text the campaign's badge, notification and squad recaps use. */
export const TOKYO_QUEST_TEXT = {
  badgeTitle: "Tokyo Arrival",
  badgeDescription: "Completed Chapter 1 of the Tokyo Quest campaign",
  badgeIcon: "🗼",
  progressNotificationTitle: "Tokyo Quest Chapter 2 — 42% Complete!",
  progressNotificationBody:
    "Your squad Dragon Scholars contributed 220 XP. Keep going to get past the Ticket Gate Guardian!",
  dragonRecap:
    "The Dragon Scholars greeted everyone from the airport bus driver to their host grandmother without a single slip. The Phoenix Writers mixed up おはよう and こんばんは twice, and the Dragons took the chapter.",
  phoenixRecap:
    "The Phoenix Writers wished half of Tokyo good evening at nine in the morning, but they learned fast and will be back stronger. The Dragon Scholars took this chapter; the next one is wide open.",
};
