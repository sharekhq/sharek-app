import { Injectable } from '@nestjs/common';
import OpenAI, { toFile } from 'openai';
import type {
  ImageEditParamsNonStreaming,
  ImageGenerateParams,
} from 'openai/resources/images';
import { shuffle } from 'lodash';
import { zodResponseFormat } from 'openai/helpers/zod';
import { z } from 'zod';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || 'sk-proj-',
});

const PicturePrompt = z.object({
  // Emitted first — structured outputs write fields in schema order, so the
  // words are resolved into a stated value before the prompt is written
  // against them (generateSlidesFromText's language field,
  // generateVideoPrompt's spokenLanguage). An anchor only: the prompt still
  // carries the words.
  inImageText: z
    .string()
    .describe(
      "The exact words that must appear inside the image, taken from the user's description as written, in their original script, never a synonym or a translation: only what would be printed on the sign, banner, label or product, never the description of what it is, where it is or who it is for. Empty when the user asked for no words."
    ),
  prompt: z
    .string()
    .describe(
      'The rewritten image prompt, written in English, carrying the words in the inImageText field verbatim inside quotation marks.'
    ),
});

// With a brand's example along, whether it goes to the image model is decided
// first, before the words and the prompt are written against it
// (BRAND_EXAMPLE_RULES).
const BrandExamplePicturePrompt = z.object({
  sendExample: z
    .boolean()
    .describe(
      "True when this description is the same kind of post as the brand's example, so the image model receives it; false for any other kind of post."
    ),
  ...PicturePrompt.shape,
});

// Which words are printed, and how they are carried: the rule
// generatePromptForPicture was sampled into (its comment has the history),
// shared with generateEditPrompt so a change of copy is decided the same way.
// Where the words go is not shared, so each caller finishes the sentence: a
// generation's sit flat on the image, an edit's in the scene it is keeping.
const IN_IMAGE_TEXT_RULES = `When the user asks for words to appear in the image, first decide which words those are: only what would be printed on the sign, banner, label or product. What the object is, where it is and who it is for describes the scene and never appears in the image; when the user did not quote the words, take the shortest span of the user's own words that reads as the copy, exactly as written — never a synonym or a tidier phrasing. Name them in the inImageText field.
Carry those words into the prompt verbatim, inside quotation marks, in their original script and spelling — never translate, transliterate, shorten or correct them`;

// Added to generatePromptForPicture's instructions only when reference images
// are attached; without them the prompt stays byte for byte what it was. The
// improver never sees the images, and told nothing it describes a subject of
// its own that competes with the one in the picture. A reference's own logo or
// lettering is the user's to keep, so the no-text rules must not strip it.
const REFERENCE_RULES = `The image model also receives the reference images the user attached, numbered from 1 in the order given; the user message says how many.
When the description points to one of them, by number in any script ("image 2", «الصورة 2», «الصورة ٢») or by ordinal («الصورة الثانية», "the second picture"), write "the … in image 2" and never describe that subject's appearance: the image supplies it, together with any logo, label or lettering it already carries, which the no-text rules above never remove.
A reference the description does not mention is used for what the description implies: its subject, its product or its look.
When the description asks for the look of a reference, set any new words the way that reference sets its own, not on a new object.`;

// An image the render receives
export type ImageInput = { data: Buffer; mime: 'image/png' | 'image/jpeg' };

// A brand's kit as the improver is told it: the image numbers of its logo and
// examples among the references, and the rest as words. With an example, the
// logo and the example as the render receives them, for the improver to see.
export type BrandBlock = {
  logo?: number;
  examples: number[];
  colours: string[];
  headingFont?: string;
  bodyFont?: string;
  pictures?: { logo?: ImageInput; example: ImageInput };
};

// Added after REFERENCE_RULES only when part of a brand's kit goes along
// (spec 053, research R6); without a brand the prompt stays byte for byte what
// it was. The kit's images follow the user's own references, so "image 2"
// still means the user's image 2, and the user message names only the parts of
// the kit that go along: which images are the brand's, its colours, its fonts.
// The no-text rules would strip the logo, so they spare the brand's own, and
// only it.
const BRAND_RULES = `The image is for a brand, and the user message names the parts of the brand's kit that go along: only those apply, and they decide how the brand's images are used.
When the user message names a reference image as the brand's logo, show that logo once, exactly as given, where a brand's own post carries it, and name it by its image number instead of describing it. It is the one logo the no-text rules above allow: they never remove it, and still forbid any other.
When the user message names reference images as the brand's examples, they are posts the brand has published: follow their layout, their type and their use of colour, but take the subject and the words from the description, never from them.
When the user message names the brand's colours, use them as the image's main colours.
When the user message names the brand's fonts, set any headline or title in the heading font and any other words in the body font, naming the typeface in the prompt.`;

// Sent in BRAND_RULES' place when the brand's example goes along (spec 056);
// a kit with no example still sends BRAND_RULES. The improver sees the logo
// and the example (BrandBlock's pictures) and decides first whether the
// description is the example's kind of post (sendExample). Never seeing it,
// it gave the example one clause and wrote a layout of its own (research R1);
// told the example's design governs, a vacancy came back as a programme
// post's template, cards and all; told to take only its look, the image model
// still copied its person, desk, cards and products wherever the prompt left
// room, since it receives the example. So the example goes only for its own
// kind of post, followed closely, and any other kind gets its feel in words
// and a layout of its own (the 2026-11-12 renders, rounds 1 to 6). The logo
// sits wherever this image's layout puts it.
const BRAND_EXAMPLE_RULES = `The image is for a brand, and the user message names the parts of the brand's kit that go along: only those apply, and they decide how the brand's images are used.
You can see the brand's images, attached in the order of their image numbers.
When the user message names a reference image as the brand's logo, show that logo once, exactly as given, wherever it fits this image's layout, and name it by its image number instead of describing it. It is the one logo the no-text rules above allow: they never remove it, and still forbid any other.
When the user message names a reference image as the brand's example, it is a post the brand has published. First decide, and answer in the sendExample field, whether this description is the same kind of post as the example: another post of its sort, such as another programme for a programme post or another product shot for a product shot.
If it is (sendExample true), the image model receives the example: say that the image follows the design of the example image by its number, keeping its layout, its places for words and its kind of imagery, with this image's own subject and words, never the example's own, and put each word in the example's matching place, naming that place. Write no layout, composition, setting, palette, lighting or camera of your own, whatever the lines above ask for.
If it isn't (sendExample false), the image model never receives the example, so never mention it or its image number: describe the brand's feel in words instead, naming each part as you see it in the example: its background, how it uses colour, its type style and weight, its visual style (a photograph, an illustration or a flat graphic) and its finish. Take nothing else from it: lay the image out for its own subject, choose the imagery this subject calls for and describe it, or say the image has none beyond its words and simple shapes, and say how each word is set.
Every word in the inImageText field appears in the prompt, quoted and exactly as written. Never leave one out.
When the user message names the brand's colours, they appear as the example uses them.
When the user message names the brand's fonts, set any headline or title in the heading font and any other words in the body font, naming the typeface in the prompt.`;

// Appended to a rewrite made with BRAND_EXAMPLE_RULES whose example goes to
// the image model, so it reaches the image model every time (research R2).
// `image` is the example's number in the render, not its number on the Brands
// page.
const EXAMPLE_PLACES_SENTENCE = (image: number) =>
  `Any place for words in the design of image ${image} that this prompt gives no words for, such as a label, a card, a panel or a button, is left out of the image: never drawn empty, and never filled with other words.`;

// generateEditPrompt's counterpart, added only when the logo goes along: an
// edit takes the logo alone, because the image being changed already carries
// the brand's look.
const BRAND_EDIT_RULES = `When the user message names one of the images as the brand's logo, the change also puts that logo on the image being edited once, exactly as given, where a brand's own post carries it, unless that image already shows it; name it by its image number instead of describing it.`;

const VoicePrompt = z.object({
  voice: z.string(),
});

// The aspect ratio reaches Veo as an API field, but the rewrite never saw it —
// so it wrote wide establishing shots and sweeping camera moves for a frame
// that is taller than it is wide. These constrain the frame only: an earlier
// version named a subject shape and a camera move, and every render obeyed it
// literally, so a Riyadh street festival and an Egyptian temple came back as
// the same rising shot of a tall central structure.
const FRAMING_DIRECTIVES = {
  vertical:
    'Compose for a vertical 9:16 frame: the subject must read clearly in a tall narrow frame, and the shot must never depend on width to make sense. Let the scene decide the framing and the camera — a quiet moment may want a still close-up, a crowd a slow drift, a performance a locked-off wide.',
  horizontal:
    'Compose for a horizontal 16:9 frame: the subject must read clearly across a wide frame. Let the scene decide the framing and the camera — a quiet moment may want a still close-up, a crowd a slow drift, a performance a locked-off wide.',
} as const;

// Veo has no audio parameter — the soundtrack is whatever the prompt implies,
// so the user's choice has to be spelled out in words.
const AUDIO_DIRECTIVES = {
  none: 'The video has no spoken words and no music — only quiet natural ambience.',
  ambient:
    'The video has no spoken words: only natural ambient sound and music that suit the scene.',
  narration:
    'The video has a spoken voiceover and no on-screen speaker. Write the exact words it says, inside quotation marks, in the spoken language identified above — one or two sentences about the scene itself, never a restatement of the user\'s request.',
} as const;

const ClipsPrompt = z.object({
  clips: z.array(
    z.object({
      from: z.number().describe('Number of the first line of the clip'),
      to: z.number().describe('Number of the last line of the clip'),
      title: z.string().describe('Short title of the clip'),
      content: z
        .string()
        .describe('Social media post to publish the clip with, no hashtags'),
    })
  ),
});

@Injectable()
export class OpenaiService {
  // The model answers with line numbers and not times, so a clip can only
  // start and end where the transcript really has a boundary
  async pickClips(
    title: string,
    language: string,
    segments: { start: number; end: number; text: string }[],
    maxClips: number
  ) {
    const { clips } = (
      await openai.chat.completions.parse(
        {
          model: 'gpt-4.1',
          messages: [
            {
              role: 'system',
              content: `You are an assistant that takes the transcript of a video and picks the parts that will work best as short vertical clips for social media.
Every line of the transcript is "number [start seconds - end seconds] text".
Pick up to ${maxClips} clips, best first. A clip is a range of consecutive lines that starts with a hook, makes one complete point and is understandable without the rest of the video.
The length of a clip is the end of its last line minus the start of its first line: it must be between 20 and 90 seconds, never longer, so check the numbers before answering.
Clips must not overlap. Write the title and the post in this language, whatever the language of these instructions: ${language}.`,
            },
            {
              role: 'user',
              content: `title: ${title}\n\n${segments
                .map(
                  (p, index) =>
                    `${index} [${p.start.toFixed(1)} - ${p.end.toFixed(1)}] ${
                      p.text
                    }`
                )
                .join('\n')}`,
            },
          ],
          response_format: zodResponseFormat(ClipsPrompt, 'clipsPrompt'),
        },
        // shorter than the activity: an attempt that was given up on must not
        // still be running, and storing clips, when its retry gets there
        { timeout: 8 * 60 * 1000, maxRetries: 0 }
      )
    ).choices[0].message.parsed || { clips: [] };

    return clips;
  }

  async generateImage(prompt: string, isVertical = false) {
    // gpt-image models always return base64 (b64_json) and do not accept the
    // `response_format` parameter, unlike the deprecated dall-e-3.
    const generate = (
      await openai.images.generate({
        prompt,
        model: 'gpt-image-2.5-sunburst',
        size: isVertical ? '1024x1536' : '1024x1024',
        // 2.5 re-based its quality labels: `high` is the tier whose render
        // budget and price match what gpt-image-2 `medium` was, so it is the
        // like-for-like pin the pricing ladder assumes. `medium` is a quarter
        // of that budget and `auto` is whatever OpenAI picks — either moves
        // the unit cost.
        quality: 'high',
      })
    ).data[0];

    if (!generate?.b64_json) {
      throw new Error('Image generation returned no image data');
    }

    return generate.b64_json;
  }

  /**
   * Frame-native renders for video slides and the AI image modal: the 2.5
   * models accept arbitrary WIDTHxHEIGHT (both edges divisible by 16, aspect
   * between 1:3 and 3:1), so the exact frame is requested. `high` for the same
   * reason generateImage pins it — it is gpt-image-2 `medium`'s budget under
   * 2.5's re-based labels. moderation 'low' keeps benign scenes from tripping
   * the default filter, and jpeg keeps a ~2MP payload small for the storage hop.
   */
  async generateImageAtSize(prompt: string, size: string): Promise<Buffer> {
    const response = await openai.images.generate({
      prompt,
      model: 'gpt-image-2.5-sunburst',
      // openai@6.27 types predate arbitrary sizes; the API accepts any
      // WIDTHxHEIGHT with both edges divisible by 16.
      size: size as ImageGenerateParams['size'],
      quality: 'high',
      moderation: 'low',
      output_format: 'jpeg',
    });
    const generate = response.data[0];

    if (!generate?.b64_json) {
      throw new Error(
        `gpt-image-2.5-sunburst returned no image: ${JSON.stringify(response).slice(0, 300)}`
      );
    }

    return Buffer.from(generate.b64_json, 'base64');
  }

  /**
   * References and edits render through the edit endpoint, with the same model,
   * quality and format as generateImageAtSize. The inputs go as files named by
   * their number, so "image N" in the prompt is the N-th file.
   *
   * moderation 'low' for the same reason generateImageAtSize sends it.
   * openai@6.27 declares it on generations only, but the edit endpoint accepts
   * it (gate G1, research R1), so the body types the field itself.
   * input_fidelity is not sent: the 2.x models read every input at high
   * fidelity and ignore it.
   */
  async editImageAtSize(
    prompt: string,
    size: string,
    inputs: ImageInput[]
  ): Promise<Buffer> {
    const body: ImageEditParamsNonStreaming &
      Pick<ImageGenerateParams, 'moderation'> = {
      prompt,
      model: 'gpt-image-2.5-sunburst',
      image: await Promise.all(
        inputs.map((input, i) =>
          toFile(
            input.data,
            `image-${i + 1}.${input.mime === 'image/png' ? 'png' : 'jpg'}`,
            { type: input.mime }
          )
        )
      ),
      // openai@6.27 types predate arbitrary sizes; the API accepts any
      // WIDTHxHEIGHT with both edges divisible by 16.
      size: size as ImageEditParamsNonStreaming['size'],
      quality: 'high',
      moderation: 'low',
      output_format: 'jpeg',
    };
    const response = await openai.images.edit(body);
    const edited = response.data[0];

    if (!edited?.b64_json) {
      throw new Error(
        `gpt-image-2.5-sunburst returned no image: ${JSON.stringify(response).slice(0, 300)}`
      );
    }

    return Buffer.from(edited.b64_json, 'base64');
  }

  /**
   * `style` is the catalog's English phrase for the style the user picked, and
   * it arrives as its own line rather than spliced into the description — the
   * client used to wrap it in HTML comments inside the prompt itself, which
   * left the model to work out which half was the request. Absent for Auto, so
   * the style is inferred from the description instead of imposed.
   *
   * The instruction set is modelled on generateImagePromptsForSlides, with the
   * text rules inverted: slides never carry words by construction, while this
   * modal's core use is a banner whose words the user typed. Upstream's
   * one-line prompt let the rewrite translate «تخفيضات 50%» on its way to the
   * renderer, which ships a real Arabic banner with the wrong words on it.
   *
   * 'low' rather than 'none' for the same reason generateSlidesFromText and
   * generateVideoPrompt buy it back: luna at zero reasoning drops constraints
   * it can satisfy implicitly, and two of these pull against each other — the
   * prompt is written in English while quoted text keeps its own script.
   *
   * With nothing quoted, luna at low reasoning took a whole prompt
   * («بانر تخفيضات 50% لمتجر ملابس في الرياض») as the banner copy in 2 of 10
   * runs, and the never-shorten rule then forbade trimming it to
   * «تخفيضات 50%» — the storefront shipped with the request written on it. So
   * the copy is a decision made before the prompt: the rule says what counts
   * as copy, `inImageText` is written first, and the prompt field is described
   * as carrying it, so the prompt is composed against a stated value rather
   * than pulling the words out afterwards. The decision is an extraction, not
   * a composition: sampled again, 1 run in 20 wrote «خصم 50%» for a request
   * that said «تخفيضات 50%», so the rule names the user's words as written.
   *
   * That also prints «30% weekend» for "design me a banner for a 30% weekend
   * for my cafe": the user named the offer rather than writing its words.
   * Letting the model finish the copy was sampled and rejected — a rule with
   * two branches kept «30% weekend» 10 times in 10 and composed «خصم 50%»
   * once in 20; an additive rule wrote "30% off this weekend" 2 times in 10
   * and reordered «تخفيضات 50%» 3 times in 20 — so the words stay an
   * extraction, and the modal's hint tells users that quotes are the
   * guarantee.
   *
   * Where the words sit was sampled too. "Write one concrete scene" with "say
   * where in the scene they appear" set the words of 25 rewrites in 40 on an
   * object nobody asked for, a hung cloth banner or a card on the counter, and
   * the sale banner above over a storefront 10 times in 10. Nothing stopped
   * extra words either: 16 of those 40 said nothing against them. So a banner's
   * or a headline's words are flat lettering on the finished image, and an
   * object carries them only when the user asks for it. Told only that, 5
   * rewrites in 50 still hung a banner on a storefront or drew a band across
   * the image, hence "the image itself is the banner": 0 in 50 with it. 39 of
   * the 40 now rule out extra words, and a chalkboard, a label and a cloth
   * banner the user named stayed on theirs 40 times in 40. All of this counts
   * rewrites, not renders.
   *
   * `references` is how many reference images the render receives
   * (REFERENCE_RULES); at 0 the request is exactly what it was before
   * references existed. `brand` says which of them are the brand's and gives
   * the rest of its kit (BRAND_RULES); without it, or with nothing in it, the
   * request is unchanged. With an example in it, BRAND_EXAMPLE_RULES takes
   * BRAND_RULES' place, the improver sees the brand's pictures and answers
   * whether the example goes: if so the prompt ends with
   * EXAMPLE_PLACES_SENTENCE, if not dropExample tells the caller to leave the
   * example out of the render.
   */
  async generatePromptForPicture(
    prompt: string,
    style?: string,
    references = 0,
    brand?: BrandBlock
  ) {
    const brandLines = [
      ...(brand?.logo ? [`Brand logo: image ${brand.logo}`] : []),
      ...(brand?.examples.map((n) => `Brand example: image ${n}`) || []),
      ...(brand?.colours.length
        ? [`Brand colours: ${brand.colours.join(', ')}`]
        : []),
      ...(brand?.headingFont
        ? [`Brand heading font: ${brand.headingFont}`]
        : []),
      ...(brand?.bodyFont ? [`Brand body font: ${brand.bodyFont}`] : []),
    ];
    const text = [
      `prompt: ${prompt}`,
      ...(style ? [`Render in this style: ${style}`] : []),
      ...(references ? [`Reference images: ${references}`] : []),
      ...brandLines,
    ].join('\n');
    // The example that may go along, and the brand's pictures the improver
    // sees to decide, in their numbers' order
    const example = brand?.examples[0];
    const pictures =
      example === undefined
        ? []
        : [brand?.pictures?.logo, brand?.pictures?.example].filter(
            (picture): picture is ImageInput => !!picture
          );

    // Typed from the schemas sent, so a renamed field can't pass unnoticed
    const parsed:
      | z.infer<typeof BrandExamplePicturePrompt>
      | z.infer<typeof PicturePrompt>
      | null = (
      await openai.chat.completions.parse({
        model: 'gpt-5.6-luna',
        reasoning_effort: 'low',
        messages: [
          {
            role: 'system',
            content: [
              `You rewrite a user's description into one prompt for an AI image generation model.
Return one prompt, in English regardless of the description's language.
Write one concrete scene: the setting, three or four distinctive visual elements, a vantage point and the lighting, with culturally accurate details — never vague crowds in unnamed places.
Keep the proper nouns: when the description names a real event, venue, city or landmark, set the scene there by name instead of abstracting it into a generic place.
${IN_IMAGE_TEXT_RULES}.
Say where the words appear. Words for a banner, poster, post, flyer or ad, or words the user calls a headline, title or caption, are flat graphic lettering set directly on the finished image, not carried by any object in the scene: the image itself is the banner or poster, so draw no banner, band or sign to hold them, and say where on the image they sit. Put words on a physical object, such as a sign, chalkboard, package or storefront, only when the user asks for that object.
Add no other words anywhere in the image.
When the user asks for no words, or mentions none, the image must contain no text: no lettering, captions, signage, subtitles, logos or watermarks anywhere in the scene.
A style may be supplied on its own line; apply it to the whole image and let it change how the scene looks, never what it shows. When no style is given, choose the one the description implies.
Describe the medium, the lighting and the camera the scene calls for — for a photographic scene, name the lens and the framing.`,
              ...(references ? [REFERENCE_RULES] : []),
              ...(brandLines.length
                ? [brand?.examples.length ? BRAND_EXAMPLE_RULES : BRAND_RULES]
                : []),
            ].join('\n'),
          },
          {
            role: 'user',
            content: pictures.length
              ? [
                  {
                    type: 'text' as const,
                    text: `${text}\nThe brand's images follow in order, image 1 first.`,
                  },
                  ...pictures.map(({ data, mime }) => ({
                    type: 'image_url' as const,
                    image_url: {
                      url: `data:${mime};base64,${data.toString('base64')}`,
                      detail: 'high' as const,
                    },
                  })),
                ]
              : text,
          },
        ],
        response_format: zodResponseFormat(
          example === undefined ? PicturePrompt : BrandExamplePicturePrompt,
          'picturePrompt'
        ),
      })
    ).choices[0].message.parsed;

    const rewritten = parsed?.prompt || '';
    // Another kind of post than the example's: the render leaves it out, but
    // only with a prompt to carry the brand's feel in words, and never one
    // that still names the example, which the render would then lack
    const dropExample =
      example !== undefined &&
      !!rewritten &&
      !!parsed &&
      'sendExample' in parsed &&
      parsed.sendExample === false &&
      !new RegExp(`\\bimage ${example}\\b`, 'i').test(rewritten);
    // An empty rewrite stays empty: it is the caller's cue to send the user's
    // own words, with the example.
    return {
      prompt:
        rewritten && example !== undefined && !dropExample
          ? `${rewritten} ${EXAMPLE_PLACES_SENTENCE(example)}`
          : rewritten,
      dropExample,
    };
  }

  /**
   * The edit counterpart of generatePromptForPicture. That rewrite writes a
   * whole scene; handed a change, it describes a new picture with the change in
   * it, and the editing model redraws everything the user meant to keep. An
   * edit is therefore rewritten as the change alone, with the rest of the image
   * named as staying as it is.
   *
   * The improver never sees the images, only how many there are (`inputs`):
   * the image being edited is image 1 and the ones added to the edit follow
   * it, as the window numbers them. Same model, reasoning and schema as
   * generatePromptForPicture, for the same reasons, and the same rule for the
   * words to print. Of a `brand`, only the logo's number is used
   * (BRAND_EDIT_RULES); without a logo the request is unchanged.
   */
  async generateEditPrompt(
    instruction: string,
    inputs: number,
    brand?: BrandBlock
  ) {
    return (
      (
        await openai.chat.completions.parse({
          model: 'gpt-5.6-luna',
          reasoning_effort: 'low',
          messages: [
            {
              role: 'system',
              content: [
                `You rewrite a change a user asks for into one instruction for an AI image editing model.
The editing model receives the image to edit as image 1 and any images the user added to the edit as image 2 onwards, in the order given; the user message says how many.
Return one instruction, in English regardless of the request's language.
State the change and only the change, and say that everything else stays exactly as it is: the composition, the subjects and their faces, any existing text, the colours and the framing. Never describe a new scene.
${IN_IMAGE_TEXT_RULES} — and say where in the scene they appear.
When the change points to one of the images, by number in any script ("image 2", «الصورة 2», «الصورة ٢») or by ordinal («الصورة الثانية», "the second picture"), write "the … in image 2" and never describe that subject's appearance: the image supplies it, together with any logo, label or lettering it already carries.`,
                ...(brand?.logo ? [BRAND_EDIT_RULES] : []),
              ].join('\n'),
            },
            {
              role: 'user',
              content: [
                `change: ${instruction}`,
                `Images: ${inputs}, image 1 is the image being edited.`,
                ...(brand?.logo ? [`Brand logo: image ${brand.logo}`] : []),
              ].join('\n'),
            },
          ],
          response_format: zodResponseFormat(PicturePrompt, 'picturePrompt'),
        })
      ).choices[0].message.parsed?.prompt || ''
    );
  }

  async generateVoiceFromText(prompt: string) {
    return (
      (
        await openai.chat.completions.parse({
          model: 'gpt-5.6-luna',
          reasoning_effort: 'none',
          messages: [
            {
              role: 'system',
              content: `You are an assistant that takes a social media post and convert it to a normal human voice, to be later added to a character, when a person talk they don\'t use "-", and sometimes they add pause with "..." to make it sounds more natural, make sure you use a lot of pauses and make it sound like a real person`,
            },
            {
              role: 'user',
              content: `prompt: ${prompt}`,
            },
          ],
          response_format: zodResponseFormat(VoicePrompt, 'voice'),
        })
      ).choices[0].message.parsed?.voice || ''
    );
  }

  async generatePosts(content: string) {
    const posts = (
      await Promise.all([
        openai.chat.completions.create({
          messages: [
            {
              role: 'assistant',
              content:
                'Generate a Twitter post from the content without emojis in the following JSON format: { "post": string } put it in an array with one element',
            },
            {
              role: 'user',
              content: content!,
            },
          ],
          n: 5,
          temperature: 1,
          model: 'gpt-4.1',
        }),
        openai.chat.completions.create({
          messages: [
            {
              role: 'assistant',
              content:
                'Generate a thread for social media in the following JSON format: Array<{ "post": string }> without emojis',
            },
            {
              role: 'user',
              content: content!,
            },
          ],
          n: 5,
          temperature: 1,
          model: 'gpt-4.1',
        }),
      ])
    ).flatMap((p) => p.choices);

    return shuffle(
      posts.map((choice) => {
        const { content } = choice.message;
        const start = content?.indexOf('[')!;
        const end = content?.lastIndexOf(']')!;
        try {
          return JSON.parse(
            '[' +
              content
                ?.slice(start + 1, end)
                .replace(/\n/g, ' ')
                .replace(/ {2,}/g, ' ') +
              ']'
          );
        } catch (e) {
          return [];
        }
      })
    );
  }
  async extractWebsiteText(content: string) {
    const websiteContent = await openai.chat.completions.create({
      messages: [
        {
          role: 'assistant',
          content:
            'You take a full website text, and extract only the article content',
        },
        {
          role: 'user',
          content,
        },
      ],
      model: 'gpt-4.1',
    });

    const { content: articleContent } = websiteContent.choices[0].message;

    return this.generatePosts(articleContent!);
  }

  async separatePosts(content: string, len: number) {
    const SeparatePostsPrompt = z.object({
      posts: z.array(z.string()),
    });

    const SeparatePostPrompt = z.object({
      post: z.string().max(len),
    });

    const posts =
      (
        await openai.chat.completions.parse({
          model: 'gpt-5.6-luna',
          reasoning_effort: 'none',
          messages: [
            {
              role: 'system',
              content: `You are an assistant that take a social media post and break it to a thread, each post must be minimum ${
                len - 10
              } and maximum ${len} characters, keeping the exact wording and break lines, however make sure you split posts based on context`,
            },
            {
              role: 'user',
              content: content,
            },
          ],
          response_format: zodResponseFormat(
            SeparatePostsPrompt,
            'separatePosts'
          ),
        })
      ).choices[0].message.parsed?.posts || [];

    return {
      posts: await Promise.all(
        posts.map(async (post: any) => {
          if (post.length <= len) {
            return post;
          }

          let retries = 4;
          while (retries) {
            try {
              return (
                (
                  await openai.chat.completions.parse({
                    model: 'gpt-5.6-luna',
                    reasoning_effort: 'none',
                    messages: [
                      {
                        role: 'system',
                        content: `You are an assistant that take a social media post and shrink it to be maximum ${len} characters, keeping the exact wording and break lines`,
                      },
                      {
                        role: 'user',
                        content: post,
                      },
                    ],
                    response_format: zodResponseFormat(
                      SeparatePostPrompt,
                      'separatePost'
                    ),
                  })
                ).choices[0].message.parsed?.post || ''
              );
            } catch (e) {
              retries--;
            }
          }

          return post;
        })
      ),
    };
  }

  async generateSlidesFromText(
    text: string,
    options: { slides: number; wordsPerSlide: number }
  ): Promise<{ styleGuide: string; slides: { text: string }[] }> {
    for (let i = 0; i < 3; i++) {
      try {
        const message = `You are an assistant that breaks a text into slides for a narrated video.
First decide the language: the language the user's prompt is mainly written in, unless the prompt explicitly asks for another language. Name it in the language field and write every slide's text in that language.
Produce exactly ${options.slides} slides. Each slide carries only its spoken text, about ${options.wordsPerSlide} words.
Also produce one styleGuide describing how every image in this video should look. The styleGuide is shared by all slides — it is what makes the video look like one piece rather than unrelated stock images.`;

        const parsed = (
          await openai.chat.completions.parse({
            model: 'gpt-5.6-luna',
            // 'low', not 'none': at zero reasoning luna randomly ignored the
            // language rule below (English or Arabic in, Spanish out). Runs
            // once per planned video, so the extra reasoning tokens are noise.
            reasoning_effort: 'low',
            messages: [
              {
                role: 'system',
                content: message,
              },
              {
                role: 'user',
                content: text,
              },
            ],
            response_format: zodResponseFormat(
              z.object({
                // Emitted first — structured outputs write fields in schema
                // order, so the language is resolved into a stated value
                // before any slide text is written against it.
                language: z
                  .string()
                  .describe(
                    "The language the slides will be spoken in: the language the user's prompt is mainly written in, unless the prompt explicitly asks for another language. Name it in English, e.g. 'Arabic'."
                  ),
                styleGuide: z
                  .string()
                  .describe(
                    'One English clause naming a medium, a colour palette, a lighting condition and a camera or rendering treatment, applied to every image in this video. Name no subject and no on-image text.'
                  ),
                slides: z
                  .array(
                    z.object({
                      text: z
                        .string()
                        .describe(
                          'The words spoken on this slide, written in the language named in the language field.'
                        ),
                    })
                  )
                  .describe('an array of slides'),
              }),
              'slides'
            ),
          })
        ).choices[0].message.parsed;

        return {
          styleGuide: parsed?.styleGuide || '',
          // The SDK types every parsed field as optional, so the text is
          // narrowed here rather than asserted; create() drops empty slides.
          slides: (parsed?.slides || []).map((slide) => ({
            text: slide.text || '',
          })),
        };
      } catch (err) {
        console.log(err);
      }
    }

    return { styleGuide: '', slides: [] };
  }

  /**
   * Image prompts are derived from the slide text the user actually approved,
   * not from the planning pass, so an edited or hand-written slide still gets
   * an image that matches what is said on it. The video's topic rides along
   * because spoken lines rarely repeat it — without it, a slide saying only
   * "luxury cars for visitors" renders as a scene from nowhere in particular.
   */
  async generateImagePromptsForSlides(
    slideTexts: string[],
    styleGuide: string,
    topic: string
  ): Promise<string[]> {
    const fallback = () => slideTexts.map((t) => t);

    try {
      const parsed = (
        await openai.chat.completions.parse({
          model: 'gpt-5.6-luna',
          reasoning_effort: 'none',
          messages: [
            {
              role: 'system',
              content: `You write image prompts for the slides of a narrated video.
Return one prompt per slide, in the same order, in English regardless of the slide language.
Describe only the subject of the image. Do not describe style, palette, lighting or camera — those are applied separately. Never ask for text, lettering or writing in the picture.
Keep the proper nouns: when the topic or a slide names a real event, venue, city or landmark, set the scene there by name instead of abstracting it into a generic place.
Write each prompt as one concrete scene: the setting, three or four distinctive visual elements, and a vantage point, with culturally accurate details — never vague crowds in unnamed places.`,
            },
            {
              role: 'user',
              content: [
                `The video's topic: ${topic}`,
                // The style guide is applied to the rendered prompt separately;
                // it is given here so subjects are chosen to suit the palette
                // and medium rather than fighting them.
                `Style the images will be rendered in: ${styleGuide}`,
                ...slideTexts.map((t, i) => `Slide ${i + 1}: ${t}`),
              ].join('\n'),
            },
          ],
          response_format: zodResponseFormat(
            z.object({
              prompts: z
                .array(z.string())
                .describe(
                  'one image prompt per slide, in the same order as the input'
                ),
            }),
            'prompts'
          ),
        })
      ).choices[0].message.parsed;

      if (!parsed?.prompts?.length) {
        return fallback();
      }

      // Pin the length by index — a short or long array would pair images with
      // the wrong slides.
      return slideTexts.map((text, i) => parsed.prompts[i] || text);
    } catch (err) {
      console.log(err);
      return fallback();
    }
  }

  /**
   * Video prompts get the same hygiene as slide image prompts: English out
   * regardless of the input language (video models follow English far better),
   * proper nouns kept, and no readable text anywhere in the scene — video
   * models fill implied signage with garbled glyphs, Arabic script worst of
   * all. Quoted dialogue is the one thing kept verbatim: it is spoken, not
   * rendered, and the user chose its language deliberately. Empty on failure
   * so the caller can fall back to the raw prompt.
   *
   * Shipping English has two side effects the prompt has to undo. Veo reads the
   * spoken language off the prompt text, so an Arabic description came back
   * narrated in English until the language was named outright; and anything it
   * reads as filmic gets letterboxed, which cost 17% of a 9:16 frame to black
   * bars. The clip is a hard 8 seconds, so a multi-shot description ends
   * mid-transition — hence the single-continuous-shot rule.
   *
   * `spokenLanguage` is a schema field rather than an instruction because luna
   * at reasoning_effort 'none' drifts on rules it can satisfy implicitly — the
   * same drift that produced random-language slides. It has to name speech
   * explicitly: as a bare `language` field it anchored the whole rewrite, and
   * an Arabic description came back as an Arabic prompt. Paired with 'low'
   * reasoning for the same reason generateSlidesFromText buys it back — ten
   * constraints at once, two of which pull against each other, since the
   * prompt stays English while the speech follows the user's language.
   */
  async generateVideoPrompt(
    prompt: string,
    audio: 'none' | 'ambient' | 'narration' = 'ambient',
    output: 'vertical' | 'horizontal' = 'vertical'
  ): Promise<string> {
    try {
      const parsed = (
        await openai.chat.completions.parse({
          model: 'gpt-5.6-luna',
          reasoning_effort: 'low',
          messages: [
            {
              role: 'system',
              content: `You rewrite a user's description into one prompt for an AI video generation model.
Return one prompt, in English regardless of the description's language.
Write one concrete scene: the setting, its distinctive visual details, the camera framing and movement, the lighting, and the ambient sound or music, with culturally accurate specifics — never vague crowds in unnamed places.
Keep the proper nouns: when the description names a real event, venue, city or landmark, set the scene there by name instead of abstracting it into a generic place.
Keep quoted dialogue exactly as written, in its original language, described as spoken lines.
Identify the language the user wrote in: any spoken audio must be in that language — name it explicitly, for example "the narrator speaks in Arabic". The prompt itself is still written in English.
${AUDIO_DIRECTIVES[audio]}
Describe a single continuous shot: no cuts, no scene changes, no transitions, and an action that resolves within eight seconds.
${FRAMING_DIRECTIVES[output]}
The scene must fill the entire frame edge to edge — never describe it as cinematic, widescreen or letterboxed, and never mention black bars or film borders.
When the description refers to an attached or reference image, keep that reference intact.
Never ask for readable text: no words, letters, numbers, logos, captions or subtitles anywhere in the scene — billboards, screens, banners and signs show only abstract shapes, patterns or light.`,
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          response_format: zodResponseFormat(
            z.object({
              spokenLanguage: z
                .string()
                .describe(
                  'the language any spoken audio must use — the language the user wrote the description in'
                ),
              prompt: z
                .string()
                .describe('the rewritten video prompt, written in English'),
            }),
            'videoPrompt'
          ),
        })
      ).choices[0].message.parsed;

      return parsed?.prompt || '';
    } catch (err) {
      console.log(err);
      return '';
    }
  }

  /**
   * Recovery path for a provider content flag: generation providers screen prompts
   * before rendering and reject real-person or brand references outright. One
   * rewrite keeps the scene while dropping what checkers reject; empty on
   * failure so the caller can give up cleanly rather than pay for a render
   * that will be flagged again.
   */
  async rewriteFlaggedPrompt(prompt: string): Promise<string> {
    try {
      const parsed = (
        await openai.chat.completions.parse({
          model: 'gpt-5.6-luna',
          reasoning_effort: 'none',
          messages: [
            {
              role: 'system',
              content: `A generation service flagged the user's prompt as violating its content policy.
Rewrite the prompt so it keeps the same scene, mood and composition while removing everything a content checker rejects: names of real people, celebrities or public figures (describe an anonymous person instead), brand names, logos, flags and political references.
Keep any quoted text that must appear inside the image exactly as it is written, in its original script — never translate, transliterate or reword it.
Return only the rewritten prompt, written in English apart from that quoted text.`,
            },
            {
              role: 'user',
              content: prompt,
            },
          ],
          response_format: zodResponseFormat(
            z.object({
              prompt: z.string().describe('the rewritten prompt'),
            }),
            'rewrittenPrompt'
          ),
        })
      ).choices[0].message.parsed;

      return parsed?.prompt || '';
    } catch (err) {
      console.log(err);
      return '';
    }
  }
}
