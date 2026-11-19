/**
 * Ground-truth source: vocabulary units.
 *
 * Every hand-authored variant carries its label in the field it sits in:
 *   misspellings  -> label "misspelled" (student clearly meant the target word, wrote it wrong)
 *   wrong         -> label "incorrect"  (a different word: synonym, related term, wrong form, wrong script)
 *   alternates    -> label "correct"    (instructor-accepted spellings or readings)
 *
 * Definition-mode answers ("word shown, write the definition") are triples:
 *   [label, studentAnswer, rationale]
 *
 * Label policy lives in data/LABEL_POLICY.md. Read it before editing.
 */

export type SemanticLabel = "correct" | "partial" | "incorrect";

export interface WrongVariant {
  text: string;
  tag:
    | "synonym"
    | "related"
    | "hypernym"
    | "wrong_form"
    | "wrong_script"
    | "confusable_vocab"
    | "opposite"
    | "descriptive_phrase";
  why: string;
}

export interface VocabWord {
  id: string;
  phrase: string;
  definition: string;
  alternates?: string[];
  /** Kana reading for Japanese words (accepted as an alternate). */
  reading?: string;
  romaji?: string;
  misspellings?: Array<{ text: string; why: string }>;
  wrong?: WrongVariant[];
  definitionAnswers?: Array<[SemanticLabel, string, string]>;
}

export interface VocabUnit {
  id: string;
  subject: string;
  language: "en" | "ja";
  words: VocabWord[];
}

export const UNITS: VocabUnit[] = [
  {
    id: "bio",
    subject: "Life science",
    language: "en",
    words: [
      {
        id: "bio-photosynthesis",
        phrase: "photosynthesis",
        definition:
          "The process by which plants use sunlight, water, and carbon dioxide to make glucose and release oxygen.",
        misspellings: [
          { text: "fotosynthesis", why: "Phonetic spelling of 'ph' as 'f'." },
          { text: "photosinthesis", why: "Vowel swap y->i, clearly the target word." },
        ],
        wrong: [
          { text: "photosynthesize", tag: "wrong_form", why: "The verb form, not the vocabulary noun." },
          { text: "food making", tag: "descriptive_phrase", why: "A description, not the vocabulary word." },
        ],
        definitionAnswers: [
          ["correct", "how plants use light energy to turn carbon dioxide and water into sugar and oxygen", "Covers inputs, energy source, and products."],
          ["correct", "Plants making food from sunlight", "Accepted grade-level definition: plants make food using light."],
          ["partial", "something plants do with sunlight", "Links plants and sunlight but never says what is produced."],
          ["incorrect", "how animals breathe in oxygen", "Describes animal breathing, not photosynthesis."],
          ["incorrect", "the breakdown of glucose to release energy", "That is cellular respiration, the reverse process."],
        ],
      },
      {
        id: "bio-mitochondria",
        phrase: "mitochondria",
        alternates: ["mitochondrion"],
        definition:
          "Organelles that release energy from food through cellular respiration, producing ATP for the cell.",
        misspellings: [
          { text: "mitocondria", why: "Missing the silent 'h'." },
          { text: "mightochondria", why: "Phonetic spelling of 'mito' as 'mighto'." },
        ],
        wrong: [
          { text: "chloroplast", tag: "related", why: "A different organelle (photosynthesis)." },
          { text: "powerhouse", tag: "descriptive_phrase", why: "A nickname, not the vocabulary word." },
        ],
      },
      {
        id: "bio-chlorophyll",
        phrase: "chlorophyll",
        definition: "The green pigment in plants that absorbs light energy for photosynthesis.",
        misspellings: [
          { text: "chlorofil", why: "Phonetic spelling of 'phyll' as 'fil'." },
          { text: "clorophyll", why: "Missing the silent 'h'." },
        ],
        wrong: [
          { text: "chloroplast", tag: "related", why: "The organelle that contains chlorophyll, not the pigment." },
          { text: "pigment", tag: "hypernym", why: "Too general; chlorophyll is one kind of pigment." },
        ],
      },
      {
        id: "bio-osmosis",
        phrase: "osmosis",
        definition:
          "The movement of water across a semipermeable membrane from an area of lower solute concentration to an area of higher solute concentration.",
        misspellings: [
          { text: "osmossis", why: "Doubled 's'." },
          { text: "ozmosis", why: "Phonetic 's' as 'z'." },
        ],
        wrong: [{ text: "diffusion", tag: "related", why: "The general process; osmosis is specifically water." }],
        definitionAnswers: [
          ["correct", "water moving through a membrane from where there is less dissolved stuff to where there is more", "Water, membrane, and correct direction."],
          ["correct", "diffusion of water across a semipermeable membrane", "Standard textbook definition."],
          ["partial", "when water moves", "Names water movement but no membrane or direction."],
          ["incorrect", "when a cell splits into two cells", "Describes cell division (mitosis)."],
          ["incorrect", "the movement of water from a high solute concentration to a low solute concentration", "Direction is reversed; water moves toward higher solute concentration."],
        ],
      },
      {
        id: "bio-enzyme",
        phrase: "enzyme",
        definition: "A protein that speeds up chemical reactions in living things without being used up.",
        misspellings: [
          { text: "enzime", why: "Vowel substitution y->i." },
          { text: "ensyme", why: "Phonetic 'z' as 's'." },
        ],
        wrong: [
          { text: "catalyst", tag: "synonym", why: "Near-synonym; the vocabulary word is 'enzyme'." },
          { text: "protein", tag: "hypernym", why: "Too general; enzymes are one kind of protein." },
        ],
        definitionAnswers: [
          ["correct", "a protein that speeds up chemical reactions in the body", "Protein plus speeds up reactions."],
          ["correct", "a biological catalyst", "Accepted precise definition."],
          ["partial", "a type of protein", "True but leaves out the function."],
          ["incorrect", "a sugar that stores energy", "Enzymes are proteins, not sugars."],
          ["incorrect", "a protein that slows down and stops all chemical reactions", "States the opposite of what enzymes do."],
        ],
      },
      {
        id: "bio-chromosome",
        phrase: "chromosome",
        definition: "A threadlike structure of DNA and protein that carries genetic information.",
        misspellings: [
          { text: "cromosome", why: "Missing the silent 'h'." },
          { text: "chromozome", why: "Phonetic 's' as 'z'." },
        ],
        wrong: [
          { text: "gene", tag: "related", why: "A segment of a chromosome, not the structure itself." },
          { text: "DNA", tag: "related", why: "The molecule chromosomes are made of, not the vocabulary word." },
        ],
      },
      {
        id: "bio-homeostasis",
        phrase: "homeostasis",
        definition: "The process by which an organism keeps its internal conditions stable.",
        misspellings: [
          { text: "homeostatis", why: "Common 'stasis' -> 'statis' slip." },
          { text: "homiostasis", why: "Vowel substitution e->i." },
        ],
        wrong: [
          { text: "equilibrium", tag: "synonym", why: "Related idea; the vocabulary word is 'homeostasis'." },
          { text: "balance", tag: "synonym", why: "Everyday synonym, not the vocabulary word." },
        ],
        definitionAnswers: [
          ["correct", "keeping the body's internal environment stable, like temperature", "Stable internal conditions with an example."],
          ["correct", "maintaining a steady internal balance", "Accepted concise definition."],
          ["partial", "staying the same", "Gestures at stability without saying internal conditions or regulation."],
          ["incorrect", "the growth of a living thing", "Describes growth, not regulation."],
          ["incorrect", "when an organism changes its internal conditions to match the outside environment", "Opposite: homeostasis resists outside changes."],
        ],
      },
      {
        id: "bio-ecosystem",
        phrase: "ecosystem",
        definition: "A community of living things interacting with each other and their physical environment.",
        misspellings: [
          { text: "ecosistem", why: "Phonetic spelling y->i and e dropped." },
          { text: "eco system", why: "Inserted space; the word is written closed." },
        ],
        wrong: [
          { text: "habitat", tag: "related", why: "Where one organism lives, not the whole interacting system." },
          { text: "environment", tag: "synonym", why: "Too broad; the vocabulary word is 'ecosystem'." },
        ],
      },
      {
        id: "bio-cytoplasm",
        phrase: "cytoplasm",
        definition: "The jelly-like fluid inside a cell that surrounds the organelles.",
        misspellings: [
          { text: "cytoplazm", why: "Phonetic 's' as 'z'." },
          { text: "sitoplasm", why: "Phonetic spelling of 'cy' as 'si'." },
        ],
        wrong: [
          { text: "nucleus", tag: "related", why: "A different cell part." },
          { text: "cytosol", tag: "synonym", why: "Near-synonym; the vocabulary word is 'cytoplasm'." },
        ],
      },
      {
        id: "bio-herbivore",
        phrase: "herbivore",
        definition: "An animal that eats only plants.",
        misspellings: [
          { text: "herbavore", why: "Vowel substitution i->a." },
          { text: "herbivor", why: "Dropped final 'e'." },
        ],
        wrong: [
          { text: "carnivore", tag: "opposite", why: "An animal that eats meat." },
          { text: "plant eater", tag: "descriptive_phrase", why: "A description, not the vocabulary word." },
        ],
      },
      {
        id: "bio-mutation",
        phrase: "mutation",
        definition: "A change in the DNA sequence of an organism.",
        misspellings: [
          { text: "mutasion", why: "Phonetic 'ti' as 'si'." },
          { text: "mutaton", why: "Dropped 'i'." },
        ],
        wrong: [
          { text: "adaptation", tag: "related", why: "A trait that helps survival, not a DNA change." },
          { text: "mutate", tag: "wrong_form", why: "The verb form, not the vocabulary noun." },
        ],
        definitionAnswers: [
          ["correct", "a change in an organism's DNA", "DNA change."],
          ["correct", "when the genetic code gets altered", "Genetic code altered = DNA change."],
          ["partial", "a change in a living thing", "Any change; does not say genetic."],
          ["incorrect", "a superpower", "Pop-culture meaning, not the science definition."],
          ["incorrect", "the copying of DNA without any changes", "Describes accurate replication, the opposite."],
        ],
      },
      {
        id: "bio-respiration",
        phrase: "respiration",
        alternates: ["cellular respiration"],
        definition: "The process in which cells break down glucose with oxygen to release energy.",
        misspellings: [
          { text: "resperation", why: "Vowel substitution i->e." },
          { text: "respiraton", why: "Dropped 'i'." },
        ],
        wrong: [
          { text: "breathing", tag: "synonym", why: "Everyday meaning; not the cell process." },
          { text: "fermentation", tag: "related", why: "A different energy-releasing process without oxygen." },
        ],
      },
    ],
  },
  {
    id: "earth",
    subject: "Earth science",
    language: "en",
    words: [
      {
        id: "earth-erosion",
        phrase: "erosion",
        definition: "The wearing away and moving of rock and soil by water, wind, or ice.",
        misspellings: [
          { text: "errosion", why: "Doubled 'r'." },
          { text: "erotion", why: "Phonetic 'sion' as 'tion'." },
        ],
        wrong: [
          { text: "weathering", tag: "related", why: "Breaking rock down in place; erosion moves it." },
          { text: "erode", tag: "wrong_form", why: "The verb form, not the vocabulary noun." },
        ],
        definitionAnswers: [
          ["correct", "the moving of soil and rock by wind, water, or ice", "Movement plus agents."],
          ["correct", "when weathered rock gets carried away by water or wind", "Transport of weathered material."],
          ["partial", "when water carries things", "Transport idea but vague about what and only one agent."],
          ["incorrect", "the breaking down of rock into smaller pieces without moving it", "That is weathering, not erosion."],
          ["incorrect", "the buildup of new land from lava", "Describes volcanic land formation."],
        ],
      },
      {
        id: "earth-evaporation",
        phrase: "evaporation",
        definition: "The change of liquid water into water vapor.",
        misspellings: [
          { text: "evaperation", why: "Vowel substitution o->e." },
          { text: "evaporasion", why: "Phonetic 'tion' as 'sion'." },
        ],
        wrong: [
          { text: "evaporate", tag: "wrong_form", why: "The verb form, not the vocabulary noun." },
          { text: "boiling", tag: "related", why: "A related but different process." },
        ],
      },
      {
        id: "earth-condensation",
        phrase: "condensation",
        definition: "The change of water vapor into liquid water.",
        misspellings: [
          { text: "condensasion", why: "Phonetic 'tion' as 'sion'." },
          { text: "condinsation", why: "Vowel substitution e->i." },
        ],
        wrong: [{ text: "precipitation", tag: "related", why: "Water falling from clouds; another vocabulary word." }],
        definitionAnswers: [
          ["correct", "when water vapor cools and turns into liquid", "Vapor to liquid on cooling."],
          ["correct", "gas changing into a liquid, like drops on a cold glass", "Gas to liquid with example."],
          ["partial", "water forming", "Vague; no phase change stated."],
          ["incorrect", "liquid water turning into vapor", "That is evaporation."],
          ["incorrect", "water falling from clouds", "That is precipitation."],
        ],
      },
      {
        id: "earth-sediment",
        phrase: "sediment",
        definition: "Small pieces of rock, sand, and other material carried and deposited by water, wind, or ice.",
        misspellings: [
          { text: "sedement", why: "Vowel substitution i->e." },
          { text: "sedimint", why: "Vowel substitution e->i." },
        ],
        wrong: [
          { text: "sedimentary", tag: "wrong_form", why: "The adjective for a rock type, not the noun." },
          { text: "soil", tag: "related", why: "Related material, not the vocabulary word." },
        ],
        definitionAnswers: [
          ["correct", "bits of rock, sand, and soil that get carried and dropped by water or wind", "Small particles transported and deposited."],
          ["correct", "small particles that settle out of water", "Accepted concise definition."],
          ["partial", "dirt", "Related material but no transport or deposition idea."],
          ["incorrect", "a type of volcano", "Unrelated landform."],
          ["incorrect", "a large solid layer of bedrock that never moves", "Opposite of loose, transported particles."],
        ],
      },
      {
        id: "earth-magma",
        phrase: "magma",
        definition: "Molten rock beneath Earth's surface.",
        misspellings: [
          { text: "magama", why: "Inserted vowel." },
          { text: "majma", why: "Phonetic 'g' as 'j'." },
        ],
        wrong: [{ text: "lava", tag: "related", why: "Molten rock above the surface, a different term." }],
        definitionAnswers: [
          ["correct", "melted rock under the ground", "Molten + below surface."],
          ["correct", "molten rock beneath the earth's surface", "Textbook definition."],
          ["partial", "something hot in a volcano", "Associated with volcanoes but not identified as molten rock."],
          ["incorrect", "cooled lava rock on the surface", "Describes solid igneous rock, not magma."],
          ["incorrect", "the center of the Earth made of solid iron", "Describes the inner core."],
        ],
      },
      {
        id: "earth-igneous",
        phrase: "igneous",
        definition: "A type of rock formed when molten rock cools and hardens.",
        misspellings: [
          { text: "ignious", why: "Vowel substitution e->i." },
          { text: "igneus", why: "Dropped 'o'." },
        ],
        wrong: [
          { text: "metamorphic", tag: "related", why: "A different rock type." },
          { text: "sedimentary", tag: "related", why: "A different rock type." },
        ],
      },
      {
        id: "earth-tectonic-plate",
        phrase: "tectonic plate",
        alternates: ["tectonic plates"],
        definition: "One of the large moving pieces of Earth's lithosphere.",
        misspellings: [
          { text: "techtonic plate", why: "Inserted 'h'." },
          { text: "tectonic plait", why: "Homophone spelling of 'plate'." },
        ],
        wrong: [
          { text: "fault", tag: "related", why: "A crack where plates move, not the plate." },
          { text: "continent", tag: "related", why: "Landmass, not a lithospheric plate." },
        ],
      },
      {
        id: "earth-atmosphere",
        phrase: "atmosphere",
        definition: "The layer of gases surrounding Earth.",
        misspellings: [
          { text: "atmosfere", why: "Phonetic 'ph' as 'f'." },
          { text: "atmousphere", why: "Inserted 'u'." },
        ],
        wrong: [
          { text: "air", tag: "synonym", why: "Everyday word, not the vocabulary term." },
          { text: "ozone", tag: "related", why: "One layer/gas within the atmosphere." },
        ],
      },
      {
        id: "earth-precipitation",
        phrase: "precipitation",
        definition: "Water that falls from clouds as rain, snow, sleet, or hail.",
        misspellings: [
          { text: "percipitation", why: "Transposed 're' -> 'er'." },
          { text: "precipitasion", why: "Phonetic 'tion' as 'sion'." },
        ],
        wrong: [
          { text: "rain", tag: "hypernym", why: "One kind of precipitation, too narrow." },
          { text: "humidity", tag: "related", why: "Water vapor in air, not falling water." },
        ],
        definitionAnswers: [
          ["correct", "water falling from the sky as rain, snow, sleet, or hail", "Falling water with forms."],
          ["correct", "rain or snow", "Accepted grade-level answer naming the main forms."],
          ["partial", "water in the sky", "Water in clouds but not falling."],
          ["incorrect", "water evaporating from the ocean", "Evaporation, not precipitation."],
          ["incorrect", "the amount of sunlight in a day", "Unrelated."],
        ],
      },
      {
        id: "earth-fossil",
        phrase: "fossil",
        definition: "The preserved remains or traces of an organism that lived long ago.",
        misspellings: [
          { text: "fosil", why: "Single 's'." },
          { text: "fossle", why: "Phonetic 'il' as 'le'." },
        ],
        wrong: [
          { text: "skeleton", tag: "related", why: "Bones, not necessarily preserved in rock." },
          { text: "dinosaur", tag: "related", why: "An organism, not the preserved remains." },
        ],
      },
    ],
  },
  {
    id: "civics",
    subject: "US history and civics",
    language: "en",
    words: [
      {
        id: "civics-amendment",
        phrase: "amendment",
        definition: "A formal change or addition to the Constitution.",
        misspellings: [
          { text: "ammendment", why: "Doubled 'm'." },
          { text: "amendmant", why: "Vowel substitution e->a." },
        ],
        wrong: [
          { text: "bill", tag: "related", why: "A proposed law, not a constitutional change." },
          { text: "amend", tag: "wrong_form", why: "The verb form, not the noun." },
        ],
        definitionAnswers: [
          ["correct", "a change or addition to the Constitution", "Textbook definition."],
          ["correct", "an official change to a law or constitution", "Formal change to a constitution."],
          ["partial", "a change", "True but does not say to what."],
          ["incorrect", "a branch of government", "Unrelated civics term."],
          ["incorrect", "a law that can never be changed", "Opposite of an amendment."],
        ],
      },
      {
        id: "civics-democracy",
        phrase: "democracy",
        definition: "A system of government in which the people hold power, usually by voting.",
        misspellings: [
          { text: "democrasy", why: "Phonetic 'c' as 's'." },
          { text: "democricy", why: "Vowel substitution a->i." },
        ],
        wrong: [
          { text: "republic", tag: "related", why: "Related form of government, not the vocabulary word." },
          { text: "monarchy", tag: "opposite", why: "Rule by a king or queen." },
        ],
      },
      {
        id: "civics-federalism",
        phrase: "federalism",
        definition: "The division of power between the national government and the state governments.",
        misspellings: [
          { text: "federelism", why: "Vowel substitution a->e." },
          { text: "fedralism", why: "Dropped 'e'." },
        ],
        wrong: [
          { text: "separation of powers", tag: "related", why: "Division among branches, not between levels." },
          { text: "federal", tag: "wrong_form", why: "The adjective, not the vocabulary noun." },
        ],
      },
      {
        id: "civics-veto",
        phrase: "veto",
        definition: "The power of the president or a governor to reject a bill passed by the legislature.",
        misspellings: [
          { text: "vito", why: "Vowel substitution e->i." },
          { text: "veeto", why: "Phonetic long 'e'." },
        ],
        wrong: [
          { text: "reject", tag: "synonym", why: "Everyday synonym, not the vocabulary word." },
          { text: "override", tag: "related", why: "Congress overturning a veto, the opposite action." },
        ],
        definitionAnswers: [
          ["correct", "when the president rejects a bill", "Executive rejection of a bill."],
          ["correct", "the power to say no to a law passed by Congress", "Power to reject legislation."],
          ["partial", "saying no", "Rejection idea but no bill, president, or law."],
          ["incorrect", "voting for a new president", "Describes an election."],
          ["incorrect", "when the president signs a bill into law", "The opposite of a veto."],
        ],
      },
      {
        id: "civics-boycott",
        phrase: "boycott",
        definition: "Refusing to buy or use goods or services as a form of protest.",
        misspellings: [
          { text: "boycot", why: "Single final 't'." },
          { text: "boicott", why: "Phonetic 'oy' as 'oi'." },
        ],
        wrong: [
          { text: "protest", tag: "hypernym", why: "Too general; a boycott is one kind of protest." },
          { text: "strike", tag: "related", why: "Refusing to work, a different protest." },
        ],
        definitionAnswers: [
          ["correct", "refusing to buy something as a protest", "Refusal to buy + protest."],
          ["correct", "when people stop using a company's products to protest", "Stop using products + protest."],
          ["partial", "a protest", "Too general; misses refusing to buy or use."],
          ["incorrect", "a type of boat", "Unrelated."],
          ["incorrect", "buying more of a product to support a company", "The opposite of a boycott."],
        ],
      },
      {
        id: "civics-abolitionist",
        phrase: "abolitionist",
        definition: "A person who worked to end slavery.",
        misspellings: [
          { text: "abolishonist", why: "Phonetic 'tion' as 'shon'." },
          { text: "abolitionest", why: "Vowel substitution i->e." },
        ],
        wrong: [
          { text: "abolition", tag: "wrong_form", why: "The movement, not the person." },
          { text: "loyalist", tag: "related", why: "A colonist loyal to Britain." },
        ],
      },
      {
        id: "civics-tariff",
        phrase: "tariff",
        definition: "A tax on imported goods.",
        misspellings: [
          { text: "tarrif", why: "Doubled consonant in the wrong place." },
          { text: "tarif", why: "Single final 'f'." },
        ],
        wrong: [
          { text: "tax", tag: "hypernym", why: "Too general; a tariff is a specific tax." },
          { text: "embargo", tag: "related", why: "A ban on trade, not a tax." },
        ],
        definitionAnswers: [
          ["correct", "a tax on goods coming into a country", "Tax on imports."],
          ["correct", "a fee on imported products", "Fee on imports."],
          ["partial", "a tax", "Leaves out imports."],
          ["incorrect", "a trade agreement that removes taxes", "Opposite (free trade)."],
          ["incorrect", "a type of map", "Unrelated."],
        ],
      },
      {
        id: "civics-constitution",
        phrase: "constitution",
        definition: "A written plan that sets up a government and its basic laws.",
        misspellings: [
          { text: "consitution", why: "Dropped 't'." },
          { text: "constitusion", why: "Phonetic 'tion' as 'sion'." },
        ],
        wrong: [
          { text: "Declaration of Independence", tag: "related", why: "A different founding document." },
          { text: "Bill of Rights", tag: "related", why: "The first ten amendments, part of the Constitution." },
        ],
      },
      {
        id: "civics-suffrage",
        phrase: "suffrage",
        definition: "The right to vote.",
        misspellings: [
          { text: "sufferage", why: "Inserted 'e' (confusion with 'suffer')." },
          { text: "suffrege", why: "Vowel substitution a->e." },
        ],
        wrong: [
          { text: "voting", tag: "synonym", why: "The act, not the vocabulary term for the right." },
          { text: "suffragist", tag: "wrong_form", why: "A person, not the right." },
        ],
        definitionAnswers: [
          ["correct", "the right to vote", "Textbook definition."],
          ["correct", "being allowed to vote in elections", "Right to vote, paraphrased."],
          ["partial", "a right", "Too general."],
          ["incorrect", "suffering or pain", "False friend from 'suffer'."],
          ["incorrect", "the right to own property", "A different right."],
        ],
      },
      {
        id: "civics-legislature",
        phrase: "legislature",
        definition: "A group of elected people with the power to make laws.",
        misspellings: [
          { text: "legeslature", why: "Vowel substitution i->e." },
          { text: "legislatur", why: "Dropped final 'e'." },
        ],
        wrong: [
          { text: "legislator", tag: "wrong_form", why: "A member of the legislature, not the body itself." },
          { text: "Congress", tag: "related", why: "The national legislature's name, not the general term." },
          { text: "judiciary", tag: "related", why: "The court branch." },
        ],
      },
    ],
  },
  {
    id: "geometry",
    subject: "Geometry",
    language: "en",
    words: [
      {
        id: "geo-hypotenuse",
        phrase: "hypotenuse",
        definition: "The longest side of a right triangle, opposite the right angle.",
        misspellings: [
          { text: "hypotenus", why: "Dropped final 'e'." },
          { text: "hypotinuse", why: "Vowel substitution e->i." },
        ],
        wrong: [
          { text: "leg", tag: "related", why: "One of the shorter sides of a right triangle." },
          { text: "hypothesis", tag: "related", why: "Similar-looking word from science." },
        ],
        definitionAnswers: [
          ["correct", "the longest side of a right triangle", "Longest side, right triangle."],
          ["correct", "the side across from the right angle", "Opposite the right angle."],
          ["partial", "a side of a triangle", "No mention of right triangle or longest side."],
          ["incorrect", "the shortest side of a right triangle", "Opposite of the definition."],
          ["incorrect", "a type of angle bigger than 90 degrees", "Describes an obtuse angle."],
        ],
      },
      {
        id: "geo-perimeter",
        phrase: "perimeter",
        definition: "The total distance around the outside of a shape.",
        misspellings: [
          { text: "perimiter", why: "Vowel substitution e->i." },
          { text: "parimeter", why: "Vowel substitution e->a." },
        ],
        wrong: [
          { text: "area", tag: "related", why: "Space inside a shape." },
          { text: "circumference", tag: "related", why: "Perimeter of a circle specifically." },
        ],
        definitionAnswers: [
          ["correct", "the distance around a shape", "Distance around."],
          ["correct", "the sum of all the side lengths of a figure", "Sum of side lengths."],
          ["partial", "the outside of a shape", "Location but not a distance."],
          ["incorrect", "the space inside a shape", "That is area."],
          ["incorrect", "the length of the longest side", "Only one side."],
        ],
      },
      {
        id: "geo-circumference",
        phrase: "circumference",
        definition: "The distance around a circle.",
        misspellings: [
          { text: "circumfrence", why: "Dropped 'e'." },
          { text: "sircumference", why: "Phonetic 'c' as 's'." },
        ],
        wrong: [
          { text: "radius", tag: "related", why: "Center-to-edge distance." },
          { text: "perimeter", tag: "hypernym", why: "General term; the vocabulary word is for circles." },
        ],
        definitionAnswers: [
          ["correct", "the distance around a circle", "Textbook definition."],
          ["correct", "the perimeter of a circle", "Equivalent definition."],
          ["partial", "part of a circle", "Vague."],
          ["incorrect", "the distance from the center to the edge of a circle", "That is the radius."],
          ["incorrect", "the area of a circle", "Area, not distance around."],
        ],
      },
      {
        id: "geo-parallel",
        phrase: "parallel",
        definition: "Describes lines in the same plane that never meet.",
        misspellings: [
          { text: "paralell", why: "Misplaced doubled 'l'." },
          { text: "parralel", why: "Doubled 'r', single 'l'." },
        ],
        wrong: [
          { text: "perpendicular", tag: "opposite", why: "Lines that meet at right angles." },
          { text: "straight", tag: "related", why: "Describes a single line, not a pair." },
        ],
      },
      {
        id: "geo-diameter",
        phrase: "diameter",
        definition: "A straight line through the center of a circle from one side to the other.",
        misspellings: [
          { text: "diamater", why: "Vowel substitution e->a." },
          { text: "dimeter", why: "Dropped 'a'." },
        ],
        wrong: [
          { text: "radius", tag: "related", why: "Half the diameter." },
          { text: "chord", tag: "hypernym", why: "Any segment with endpoints on the circle." },
        ],
      },
      {
        id: "geo-isosceles",
        phrase: "isosceles",
        definition: "Describes a triangle with at least two sides of equal length.",
        misspellings: [
          { text: "isoceles", why: "Dropped 's' (very common)." },
          { text: "isoseles", why: "Phonetic 'sc' as 's'." },
        ],
        wrong: [
          { text: "equilateral", tag: "related", why: "All three sides equal, a different term." },
          { text: "scalene", tag: "opposite", why: "No equal sides." },
        ],
        definitionAnswers: [
          ["correct", "a triangle with two equal sides", "Two equal sides."],
          ["correct", "a triangle where at least two sides are the same length", "Precise definition."],
          ["partial", "a kind of triangle", "Category only."],
          ["incorrect", "a triangle with no equal sides", "That is scalene."],
          ["incorrect", "a triangle with a right angle", "That is a right triangle."],
        ],
      },
      {
        id: "geo-perpendicular",
        phrase: "perpendicular",
        definition: "Describes lines that meet at a right angle.",
        misspellings: [
          { text: "perpindicular", why: "Vowel substitution e->i." },
          { text: "perpendiculer", why: "Vowel substitution a->e." },
        ],
        wrong: [
          { text: "parallel", tag: "opposite", why: "Lines that never meet." },
          { text: "intersecting", tag: "hypernym", why: "Any crossing lines, not only at right angles." },
        ],
        definitionAnswers: [
          ["correct", "lines that meet at a right angle", "Textbook definition."],
          ["correct", "two lines that cross to form 90 degree angles", "90 degrees = right angle."],
          ["partial", "lines that cross", "Crossing but no right angle."],
          ["incorrect", "lines that never meet", "That is parallel."],
          ["incorrect", "a slanted line", "Unrelated to right angles."],
        ],
      },
      {
        id: "geo-vertex",
        phrase: "vertex",
        definition: "The point where two or more lines or edges meet.",
        misspellings: [
          { text: "vertix", why: "Vowel substitution e->i." },
          { text: "vertecks", why: "Phonetic 'x' as 'cks'." },
        ],
        wrong: [
          { text: "edge", tag: "related", why: "The line segment, not the meeting point." },
          { text: "angle", tag: "related", why: "Formed at a vertex, but not the point itself." },
        ],
      },
    ],
  },
  {
    id: "ela",
    subject: "Literary terms",
    language: "en",
    words: [
      {
        id: "ela-metaphor",
        phrase: "metaphor",
        definition: "A comparison between two unlike things without using like or as.",
        misspellings: [
          { text: "metafor", why: "Phonetic 'ph' as 'f'." },
          { text: "metaphore", why: "Added 'e'." },
        ],
        wrong: [
          { text: "simile", tag: "related", why: "Comparison using like or as." },
          { text: "comparison", tag: "hypernym", why: "Too general." },
        ],
        definitionAnswers: [
          ["correct", "comparing two things without using like or as", "Comparison without like/as."],
          ["correct", "saying one thing is another, like 'time is money'", "Direct comparison with example."],
          ["partial", "a comparison", "Missing the without-like-or-as distinction."],
          ["incorrect", "a comparison using like or as", "That is a simile."],
          ["incorrect", "a word that sounds like what it means", "That is onomatopoeia."],
        ],
      },
      {
        id: "ela-simile",
        phrase: "simile",
        definition: "A comparison between two unlike things using like or as.",
        misspellings: [
          { text: "similie", why: "Inserted 'i'." },
          { text: "simily", why: "Phonetic final 'e' as 'y'." },
        ],
        wrong: [
          { text: "metaphor", tag: "related", why: "Comparison without like or as." },
          { text: "similar", tag: "related", why: "Everyday adjective that looks alike." },
        ],
      },
      {
        id: "ela-alliteration",
        phrase: "alliteration",
        definition: "The repetition of the same beginning consonant sound in nearby words.",
        misspellings: [
          { text: "aliteration", why: "Single 'l'." },
          { text: "alliterasion", why: "Phonetic 'tion' as 'sion'." },
        ],
        wrong: [
          { text: "rhyme", tag: "related", why: "Repeated ending sounds, not beginning sounds." },
          { text: "assonance", tag: "related", why: "Repeated vowel sounds." },
        ],
      },
      {
        id: "ela-protagonist",
        phrase: "protagonist",
        definition: "The main character of a story.",
        misspellings: [
          { text: "protaganist", why: "Vowel substitution o->a." },
          { text: "protagenist", why: "Vowel substitution o->e." },
        ],
        wrong: [
          { text: "antagonist", tag: "opposite", why: "The opposing character or force." },
          { text: "hero", tag: "synonym", why: "Everyday word, not the vocabulary term." },
        ],
        definitionAnswers: [
          ["correct", "the main character", "Textbook definition."],
          ["correct", "the central character the story is about", "Central character."],
          ["partial", "a character", "Any character."],
          ["incorrect", "the villain who fights the hero", "That is the antagonist."],
          ["incorrect", "the person who wrote the story", "That is the author."],
        ],
      },
      {
        id: "ela-antagonist",
        phrase: "antagonist",
        definition: "The character or force that opposes the main character.",
        misspellings: [
          { text: "antaganist", why: "Vowel substitution o->a." },
          { text: "antagonest", why: "Vowel substitution i->e." },
        ],
        wrong: [
          { text: "villain", tag: "synonym", why: "Everyday word, not the vocabulary term." },
          { text: "protagonist", tag: "opposite", why: "The main character." },
        ],
      },
      {
        id: "ela-foreshadowing",
        phrase: "foreshadowing",
        definition: "Hints or clues about what will happen later in a story.",
        misspellings: [
          { text: "forshadowing", why: "Dropped 'e'." },
          { text: "foreshaddowing", why: "Doubled 'd'." },
        ],
        wrong: [
          { text: "flashback", tag: "opposite", why: "A scene from the past." },
          { text: "foreshadow", tag: "wrong_form", why: "The verb form, not the noun." },
        ],
      },
      {
        id: "ela-onomatopoeia",
        phrase: "onomatopoeia",
        definition: "A word that imitates the sound it describes.",
        misspellings: [
          { text: "onomatopia", why: "Dropped 'oe' -> phonetic 'ia'." },
          { text: "onomatopeia", why: "Transposed 'oe' -> 'eo' (very common)." },
        ],
        wrong: [
          { text: "alliteration", tag: "related", why: "Repeated beginning sounds." },
          { text: "sound word", tag: "descriptive_phrase", why: "A description, not the vocabulary word." },
        ],
        definitionAnswers: [
          ["correct", "a word that sounds like the noise it describes, like buzz", "Imitates sound, with example."],
          ["correct", "words that imitate sounds", "Concise definition."],
          ["partial", "a sound", "Mentions sound but not a word imitating it."],
          ["incorrect", "repeating the first sound of words", "That is alliteration."],
          ["incorrect", "a big exaggeration", "That is hyperbole."],
        ],
      },
      {
        id: "ela-personification",
        phrase: "personification",
        definition: "Giving human qualities to something that is not human.",
        misspellings: [
          { text: "personafication", why: "Vowel substitution i->a." },
          { text: "personificasion", why: "Phonetic 'tion' as 'sion'." },
        ],
        wrong: [
          { text: "personality", tag: "related", why: "Similar-looking everyday word." },
          { text: "anthropomorphism", tag: "synonym", why: "Near-synonym; the vocabulary word is 'personification'." },
        ],
        definitionAnswers: [
          ["correct", "giving human traits to things that aren't human", "Human traits to non-human things."],
          ["correct", "describing an object or animal as if it were a person", "Equivalent definition."],
          ["partial", "describing something", "Far too general."],
          ["incorrect", "a story about a real person's life", "That is a biography."],
          ["incorrect", "comparing two things using like or as", "That is a simile."],
        ],
      },
      {
        id: "ela-hyperbole",
        phrase: "hyperbole",
        definition: "Extreme exaggeration used for emphasis.",
        misspellings: [
          { text: "hyperbowl", why: "Phonetic spelling of the pronunciation." },
          { text: "hyperboly", why: "Phonetic final 'e' as 'y'." },
        ],
        wrong: [
          { text: "exaggeration", tag: "synonym", why: "Everyday synonym, not the vocabulary term." },
          { text: "understatement", tag: "opposite", why: "Making something seem smaller." },
        ],
        definitionAnswers: [
          ["correct", "an extreme exaggeration", "Textbook definition."],
          ["correct", "saying something way bigger than it really is for effect, like 'I've told you a million times'", "Exaggeration for effect with example."],
          ["partial", "a figure of speech", "Category only."],
          ["incorrect", "an understatement that makes something seem smaller", "Opposite."],
          ["incorrect", "a type of poem with 14 lines", "That is a sonnet."],
        ],
      },
      {
        id: "ela-theme",
        phrase: "theme",
        definition: "The central message or lesson of a story.",
        misspellings: [
          { text: "theam", why: "Phonetic 'eme' as 'eam'." },
          { text: "theem", why: "Phonetic long 'e'." },
        ],
        wrong: [
          { text: "plot", tag: "related", why: "Sequence of events." },
          { text: "moral", tag: "synonym", why: "Related idea, not the vocabulary term." },
        ],
      },
    ],
  },
  {
    id: "ja1",
    subject: "Japanese 1",
    language: "ja",
    words: [
      {
        id: "ja-gakkou",
        phrase: "学校",
        reading: "がっこう",
        romaji: "gakkou",
        definition: "school",
        misspellings: [
          { text: "がこう", why: "Missing small っ (double consonant), the most common beginner error." },
          { text: "がっこ", why: "Missing the long vowel う." },
          { text: "学効", why: "Wrong kanji from IME conversion with the same reading." },
        ],
        wrong: [{ text: "gakkou", tag: "wrong_script", why: "Romaji; the course requires Japanese script." }],
        definitionAnswers: [
          ["correct", "school", "Exact gloss."],
          ["correct", "a place where students go to learn", "Paraphrase of school."],
          ["partial", "building", "Too broad."],
          ["incorrect", "teacher", "That is 先生."],
          ["incorrect", "library", "That is 図書館."],
        ],
      },
      {
        id: "ja-sensei",
        phrase: "先生",
        reading: "せんせい",
        romaji: "sensei",
        definition: "teacher",
        misspellings: [
          { text: "せんせ", why: "Dropped final い of the long vowel." },
          { text: "せんせえ", why: "Long vowel written with え instead of い." },
        ],
        wrong: [
          { text: "sensei", tag: "wrong_script", why: "Romaji; the course requires Japanese script." },
          { text: "学生", tag: "confusable_vocab", why: "Means student, another vocabulary word." },
        ],
        definitionAnswers: [
          ["correct", "teacher", "Exact gloss."],
          ["correct", "an instructor (also used for doctors)", "Accurate gloss with usage note."],
          ["partial", "a person", "Too broad."],
          ["incorrect", "student", "That is 学生."],
          ["incorrect", "school", "That is 学校."],
        ],
      },
      {
        id: "ja-gakusei",
        phrase: "学生",
        reading: "がくせい",
        romaji: "gakusei",
        definition: "student",
        misspellings: [
          { text: "がくせ", why: "Dropped final い of the long vowel." },
          { text: "がくせえ", why: "Long vowel written with え." },
        ],
        wrong: [{ text: "gakusei", tag: "wrong_script", why: "Romaji; the course requires Japanese script." }],
      },
      {
        id: "ja-benkyou",
        phrase: "勉強",
        reading: "べんきょう",
        romaji: "benkyou",
        definition: "study; studying",
        misspellings: [
          { text: "べんきょ", why: "Missing the long vowel う." },
          { text: "べんきよう", why: "Full-size よ instead of small ょ." },
        ],
        wrong: [{ text: "benkyou", tag: "wrong_script", why: "Romaji; the course requires Japanese script." }],
      },
      {
        id: "ja-hon",
        phrase: "本",
        reading: "ほん",
        romaji: "hon",
        definition: "book",
        misspellings: [{ text: "ほn", why: "IME left the final n unconverted." }],
        wrong: [{ text: "hon", tag: "wrong_script", why: "Romaji; the course requires Japanese script." }],
      },
      {
        id: "ja-mizu",
        phrase: "水",
        reading: "みず",
        romaji: "mizu",
        definition: "water",
        misspellings: [{ text: "みづ", why: "Uses づ instead of ず, a common kana spelling error." }],
        wrong: [
          { text: "mizu", tag: "wrong_script", why: "Romaji; the course requires Japanese script." },
          { text: "氷", tag: "related", why: "Means ice." },
        ],
      },
      {
        id: "ja-tomodachi",
        phrase: "友達",
        reading: "ともだち",
        romaji: "tomodachi",
        definition: "friend",
        misspellings: [
          { text: "ともたち", why: "Missing dakuten on ち." },
        ],
        wrong: [{ text: "tomodachi", tag: "wrong_script", why: "Romaji; the course requires Japanese script." }],
        definitionAnswers: [
          ["correct", "friend", "Exact gloss."],
          ["correct", "friends; a pal", "Accurate gloss."],
          ["partial", "a person you know", "Closer to acquaintance."],
          ["incorrect", "family", "That is 家族."],
          ["incorrect", "enemy", "Opposite meaning."],
        ],
      },
      {
        id: "ja-densha",
        phrase: "電車",
        reading: "でんしゃ",
        romaji: "densha",
        definition: "train",
        misspellings: [
          { text: "でんしや", why: "Full-size や instead of small ゃ." },
          { text: "電者", why: "Wrong kanji with the same reading (しゃ)." },
        ],
        wrong: [
          { text: "densha", tag: "wrong_script", why: "Romaji; the course requires Japanese script." },
          { text: "自転車", tag: "related", why: "Means bicycle." },
        ],
      },
      {
        id: "ja-taberu",
        phrase: "食べる",
        reading: "たべる",
        romaji: "taberu",
        definition: "to eat",
        misspellings: [
          { text: "食る", why: "Missing okurigana べ." },
          { text: "たべるう", why: "Stray extra kana." },
        ],
        wrong: [
          { text: "taberu", tag: "wrong_script", why: "Romaji; the course requires Japanese script." },
          { text: "飲む", tag: "related", why: "Means to drink." },
        ],
        definitionAnswers: [
          ["correct", "to eat", "Exact gloss."],
          ["correct", "eat", "Accepted gloss without 'to'."],
          ["partial", "food", "Noun instead of the verb."],
          ["incorrect", "to drink", "That is 飲む."],
          ["incorrect", "to sleep", "That is 寝る."],
        ],
      },
      {
        id: "ja-ookii",
        phrase: "大きい",
        reading: "おおきい",
        romaji: "ookii",
        definition: "big",
        misspellings: [
          { text: "おうきい", why: "Long vowel written おう instead of おお, a classic error." },
          { text: "大い", why: "Missing okurigana き." },
        ],
        wrong: [
          { text: "ookii", tag: "wrong_script", why: "Romaji; the course requires Japanese script." },
          { text: "小さい", tag: "opposite", why: "Means small." },
        ],
      },
      {
        id: "ja-tokei",
        phrase: "時計",
        reading: "とけい",
        romaji: "tokei",
        definition: "clock; watch",
        misspellings: [
          { text: "とけえ", why: "Long vowel written with え." },
          { text: "時経", why: "Wrong kanji with the same reading (けい)." },
        ],
        wrong: [{ text: "tokei", tag: "wrong_script", why: "Romaji; the course requires Japanese script." }],
      },
      {
        id: "ja-kitte",
        phrase: "切手",
        reading: "きって",
        romaji: "kitte",
        definition: "postage stamp",
        misspellings: [{ text: "きて", why: "Missing small っ; in context clearly the target word." }],
        wrong: [{ text: "kitte", tag: "wrong_script", why: "Romaji; the course requires Japanese script." }],
      },
      {
        id: "ja-byouin",
        phrase: "病院",
        reading: "びょういん",
        romaji: "byouin",
        definition: "hospital",
        misspellings: [{ text: "びょいん", why: "Missing the long vowel う." }],
        wrong: [
          { text: "びよういん", tag: "confusable_vocab", why: "Reading of 美容院 (beauty salon), another vocabulary word." },
          { text: "byouin", tag: "wrong_script", why: "Romaji; the course requires Japanese script." },
        ],
      },
      {
        id: "ja-biyouin",
        phrase: "美容院",
        reading: "びよういん",
        romaji: "biyouin",
        definition: "beauty salon",
        misspellings: [{ text: "びよいん", why: "Missing the long vowel う." }],
        wrong: [{ text: "病院", tag: "confusable_vocab", why: "Means hospital, another vocabulary word." }],
      },
      {
        id: "ja-kinou",
        phrase: "昨日",
        reading: "きのう",
        romaji: "kinou",
        definition: "yesterday",
        misspellings: [{ text: "きのお", why: "Long vowel written お instead of う." }],
        wrong: [
          { text: "kinou", tag: "wrong_script", why: "Romaji; the course requires Japanese script." },
          { text: "明日", tag: "opposite", why: "Means tomorrow." },
        ],
        definitionAnswers: [
          ["correct", "yesterday", "Exact gloss."],
          ["correct", "the day before today", "Paraphrase."],
          ["partial", "a day", "Too broad."],
          ["incorrect", "tomorrow", "That is 明日."],
          ["incorrect", "today", "That is 今日."],
        ],
      },
    ],
  },
];
