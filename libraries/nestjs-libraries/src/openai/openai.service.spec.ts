// The service builds its OpenAI client at module scope and never exports it, so
// the only way to see what it sends is to stand in for the SDK. Only the default
// export is mocked — `openai/helpers/zod` stays real, because zodResponseFormat
// is what puts `strict: true` on the schema and that is worth exercising.
const mockParse = jest.fn(async () => ({
  choices: [{ message: { parsed: {} } }],
}));
const mockCreate = jest.fn();
const mockImagesGenerate = jest.fn(async () => ({
  data: [{ b64_json: 'B64' }],
}));
const mockImagesEdit = jest.fn<
  Promise<{ data: { b64_json?: string }[] }>,
  [Record<string, unknown>]
>(async () => ({ data: [{ b64_json: 'EDITB64' }] }));
// The SDK's file wrapper, reduced to what it was handed, so the files the edit
// call sends can be read back in order.
const mockToFile = jest.fn(
  async (data: Buffer, name: string, options?: { type?: string }) => ({
    data,
    name,
    type: options?.type,
  })
);
jest.mock('openai', () => ({
  __esModule: true,
  default: class {
    chat = { completions: { parse: mockParse, create: mockCreate } };
    images = { generate: mockImagesGenerate, edit: mockImagesEdit };
  },
  toFile: mockToFile,
}));

import { BrandBlock, OpenaiService } from './openai.service';

const service = new OpenaiService();

// Reasoning tokens bill as output and gpt-5.6 defaults to 'medium', so an
// unpinned call costs more than the gpt-4.1 it replaced rather than less. None
// of these calls binds a tool, so 'none' is purely about not buying reasoning.
// The calls that hold many constraints at once are the exceptions — they run
// at 'low' and are pinned in their own describe blocks below.
describe('OpenaiService model configuration', () => {
  beforeEach(() => mockParse.mockClear());

  const liveCalls: [string, () => Promise<unknown>][] = [
    ['generateVoiceFromText', () => service.generateVoiceFromText('some post')],
    ['separatePosts', () => service.separatePosts('a long post', 280)],
    [
      'generateImagePromptsForSlides',
      () =>
        service.generateImagePromptsForSlides(
          ['one'],
          'warm cinematic',
          'a video about Riyadh Season'
        ),
    ],
    [
      'rewriteFlaggedPrompt',
      () => service.rewriteFlaggedPrompt('a football star on stage'),
    ],
  ];

  it.each(liveCalls)(
    '%s runs gpt-5.6-luna with reasoning off',
    async (_name, call) => {
      await call();
      expect(mockParse).toHaveBeenCalled();
      for (const [params] of mockParse.mock.calls as unknown as [
        { model: string; reasoning_effort: string; temperature?: number }
      ][]) {
        expect(params.model).toBe('gpt-5.6-luna');
        expect(params.reasoning_effort).toBe('none');
        expect(params).not.toHaveProperty('temperature');
      }
    }
  );

  // zodResponseFormat emits strict: true, which is what makes the schema binding
  // enforced at decode time rather than merely suggested. Structured outputs are
  // supported on gpt-5.6, so this survives the model change.
  it('asks for a strict json schema', async () => {
    await service.generateSlidesFromText('a script', {
      slides: 4,
      wordsPerSlide: 20,
    });
    const [params] = mockParse.mock.calls[0] as unknown as [
      { response_format: { type: string; json_schema: { strict: boolean } } }
    ];
    expect(params.response_format.type).toBe('json_schema');
    expect(params.response_format.json_schema.strict).toBe(true);
  });
});

// The style the user picked travels as its own segment of the model input, not
// spliced into their sentence — the client used to wrap it in HTML comments
// inside the prompt, which made the style indistinguishable from the request.
describe('OpenaiService.generatePromptForPicture', () => {
  beforeEach(() => {
    mockParse.mockReset();
    mockParse.mockResolvedValue({ choices: [{ message: { parsed: {} } }] });
  });

  const userMessage = () =>
    (mockParse.mock.calls[0][0] as any).messages[1].content as string;

  it('sends the description as its own line', async () => {
    await service.generatePromptForPicture('a pomegranate on a brass tray');
    expect(userMessage()).toContain('a pomegranate on a brass tray');
  });

  it('adds the style as a separate segment when one was chosen', async () => {
    await service.generatePromptForPicture(
      'a pomegranate on a brass tray',
      'a watercolour painting with soft bleeding washes'
    );
    const lines = userMessage().split('\n');
    expect(lines.length).toBeGreaterThan(1);
    expect(
      lines.some((line) =>
        line.includes('a watercolour painting with soft bleeding washes')
      )
    ).toBe(true);
    // The style must not be glued onto the description's line.
    expect(
      lines.find((line) => line.includes('a pomegranate on a brass tray'))
    ).not.toContain('watercolour');
  });

  // Auto imposes nothing: no style segment at all, rather than a segment
  // saying "auto" that the model would then have to interpret.
  it('sends no style segment for Auto', async () => {
    await service.generatePromptForPicture('a pomegranate on a brass tray');
    expect(userMessage().toLowerCase()).not.toContain('style');
  });

  it('keeps quoted Arabic in-image text untouched', async () => {
    await service.generatePromptForPicture(
      'صمّم لافتة مكتوب عليها "تخفيضات 50%"'
    );
    expect(userMessage()).toContain('"تخفيضات 50%"');
  });

  // The instruction set the enhancement is worth having at all. Upstream's was
  // a one-liner asking for "a very long and descriptive explanation", which
  // left the model free to translate the words a user asked to see in the
  // image — the failure that ships a banner with the wrong Arabic on it.
  describe('instruction set', () => {
    const systemPrompt = async () => {
      await service.generatePromptForPicture('a banner');
      return (mockParse.mock.calls[0][0] as any).messages[0].content as string;
    };
    const schemaOf = () =>
      (mockParse.mock.calls[0][0] as any).response_format.json_schema.schema;

    it('requires requested in-image text to survive verbatim, in its own script', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/verbatim/i);
      expect(system).toMatch(/original script/i);
      expect(system).toMatch(/never translate/i);
    });

    it('defaults to an image with no text at all', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/no text/i);
      expect(system).toMatch(/watermark/i);
      expect(system).toMatch(/logos/i);
    });

    it('asks for a concrete scene and keeps proper nouns', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/concrete scene/i);
      expect(system).toMatch(/proper nouns/i);
      expect(system).toMatch(/culturally accurate/i);
    });

    // A scene and "say where in the scene" together put a headline on an
    // invented sign or card, on a banner hung in the picture rather than on
    // the picture that is the banner.
    it("sets a banner's words flat on the finished image", async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/banner, poster, post, flyer or ad/i);
      expect(system).toMatch(/headline, title or caption/i);
      expect(system).toMatch(
        /flat graphic lettering set directly on the finished image/i
      );
      expect(system).toMatch(/say where on the image they sit/i);
      expect(system).not.toMatch(/say where in the scene/i);
    });

    // Told only that the words are flat, a rewrite that chose a storefront scene
    // still hung a banner on it, or drew one across the top to hold them.
    it('makes the image the banner, rather than a banner inside it', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/the image itself is the banner or poster/i);
      expect(system).toMatch(/draw no banner, band or sign to hold them/i);
    });

    it('keeps words on a physical object only when the user asks for that object', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/sign, chalkboard, package or storefront/i);
      expect(system).toMatch(/only when the user asks for that object/i);
    });

    // The no-text rule only speaks when the user asks for no words, so once
    // they asked for a headline nothing stopped a tagline or a signpost.
    it('adds no words beyond the ones asked for', async () => {
      expect(await systemPrompt()).toMatch(
        /add no other words anywhere in the image/i
      );
    });

    // Auto is the default, so "no style given" has to be a case the prompt
    // handles rather than a gap it falls into.
    it('tells the model what to do when no style is given', async () => {
      expect(await systemPrompt()).toMatch(/when no style is given/i);
    });

    // Paired with the same remedy generateSlidesFromText and
    // generateVideoPrompt needed: at zero reasoning luna drops constraints it
    // could satisfy implicitly, and this prompt now carries eight of them —
    // two of which pull against each other, since the prompt is written in
    // English while the quoted in-image text must stay in its own script.
    it('runs gpt-5.6-luna with low reasoning', async () => {
      await service.generatePromptForPicture('a banner');
      const [params] = mockParse.mock.calls[0] as unknown as [
        { model: string; reasoning_effort: string; temperature?: number }
      ];
      expect(params.model).toBe('gpt-5.6-luna');
      expect(params.reasoning_effort).toBe('low');
      expect(params).not.toHaveProperty('temperature');
    });

    // The 2-in-10 failure: with nothing quoted, luna at low reasoning took the
    // whole prompt («بانر تخفيضات 50% لمتجر ملابس في الرياض») as the banner
    // copy, and the never-shorten rule then forbade trimming it to
    // «تخفيضات 50%». The words have to be a decision the prompt is written
    // against, not an afterthought pulled out of it.
    it('separates the words to print from the description of the scene', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/only what would be printed/i);
      expect(system).toMatch(/never appears in the image/i);
      expect(system).toMatch(/shortest span/i);
    });

    // Same remedy as generateSlidesFromText's language field and
    // generateVideoPrompt's spokenLanguage: structured outputs write fields
    // in schema order, so the words are resolved into a stated value before
    // any prompt is written against them.
    it('resolves the in-image words as the first field of the schema', async () => {
      await service.generatePromptForPicture('a banner');
      const { properties } = schemaOf();
      expect(Object.keys(properties)[0]).toBe('inImageText');
      expect(properties.inImageText.description).toMatch(/printed on/i);
      expect(properties.inImageText.description).toMatch(/empty/i);
    });

    // The other half of the remedy, the one generateVideoPrompt's
    // spokenLanguage taught: the schema descriptions are what the model
    // actually reads, so the prompt field has to say it carries the words the
    // inImageText field names, and the instruction has to name that field.
    it('ties the prompt to the words named in the inImageText field', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/inImageText field/);
      expect(schemaOf().properties.prompt.description).toMatch(/inImageText/);
    });

    // On the re-sample, 1 run in 20 wrote «خصم 50%» for a request that said
    // «تخفيضات 50%»: "the shortest phrase that reads as the copy" read as
    // "write one", and the verbatim rule only governs carrying words already
    // chosen. The choosing has to be an extraction from the user's text too.
    it('takes the words as the user wrote them, never a synonym', async () => {
      const system = await systemPrompt();
      expect(system).toMatch(/user's own words/i);
      expect(system).toMatch(/exactly as written/i);
      expect(schemaOf().properties.inImageText.description).toMatch(
        /never a synonym/i
      );
    });

    it('still returns a single prompt through a strict schema', async () => {
      await service.generatePromptForPicture('a banner');
      const [params] = mockParse.mock.calls[0] as unknown as [
        { response_format: { type: string; json_schema: { strict: boolean } } }
      ];
      expect(params.response_format.type).toBe('json_schema');
      expect(params.response_format.json_schema.strict).toBe(true);
      expect(Object.keys(schemaOf().properties)).toEqual([
        'inImageText',
        'prompt',
      ]);
    });
  });

  // The improver never sees the images. Told nothing about them, it writes a
  // description of its own that competes with the picture the user attached
  // (feature 031-ai-image-references-edit, research R7).
  describe('with reference images', () => {
    // Captured from the code before references existed, and changed since only
    // for where a banner's words sit. A render without references must send
    // these exact bytes (SC-007), so they are pinned whole rather than by the
    // phrases the other cases look for.
    const TODAY_SYSTEM = `You rewrite a user's description into one prompt for an AI image generation model.
Return one prompt, in English regardless of the description's language.
Write one concrete scene: the setting, three or four distinctive visual elements, a vantage point and the lighting, with culturally accurate details — never vague crowds in unnamed places.
Keep the proper nouns: when the description names a real event, venue, city or landmark, set the scene there by name instead of abstracting it into a generic place.
When the user asks for words to appear in the image, first decide which words those are: only what would be printed on the sign, banner, label or product. What the object is, where it is and who it is for describes the scene and never appears in the image; when the user did not quote the words, take the shortest span of the user's own words that reads as the copy, exactly as written — never a synonym or a tidier phrasing. Name them in the inImageText field.
Carry those words into the prompt verbatim, inside quotation marks, in their original script and spelling — never translate, transliterate, shorten or correct them.
Say where the words appear. Words for a banner, poster, post, flyer or ad, or words the user calls a headline, title or caption, are flat graphic lettering set directly on the finished image, not carried by any object in the scene: the image itself is the banner or poster, so draw no banner, band or sign to hold them, and say where on the image they sit. Put words on a physical object, such as a sign, chalkboard, package or storefront, only when the user asks for that object.
Add no other words anywhere in the image.
When the user asks for no words, or mentions none, the image must contain no text: no lettering, captions, signage, subtitles, logos or watermarks anywhere in the scene.
A style may be supplied on its own line; apply it to the whole image and let it change how the scene looks, never what it shows. When no style is given, choose the one the description implies.
Describe the medium, the lighting and the camera the scene calls for — for a photographic scene, name the lens and the framing.`;

    // REFERENCE_RULES and BRAND_RULES as they were on main before spec 056. A
    // kit that sends no example must still send these exact bytes (spec 056,
    // FR-005, SC-003).
    const TODAY_REFERENCE_RULES = `The image model also receives the reference images the user attached, numbered from 1 in the order given; the user message says how many.
When the description points to one of them, by number in any script ("image 2", «الصورة 2», «الصورة ٢») or by ordinal («الصورة الثانية», "the second picture"), write "the … in image 2" and never describe that subject's appearance: the image supplies it, together with any logo, label or lettering it already carries, which the no-text rules above never remove.
A reference the description does not mention is used for what the description implies: its subject, its product or its look.
When the description asks for the look of a reference, set any new words the way that reference sets its own, not on a new object.`;
    const TODAY_BRAND_RULES = `The image is for a brand, and the user message names the parts of the brand's kit that go along: only those apply, and they decide how the brand's images are used.
When the user message names a reference image as the brand's logo, show that logo once, exactly as given, where a brand's own post carries it, and name it by its image number instead of describing it. It is the one logo the no-text rules above allow: they never remove it, and still forbid any other.
When the user message names reference images as the brand's examples, they are posts the brand has published: follow their layout, their type and their use of colour, but take the subject and the words from the description, never from them.
When the user message names the brand's colours, use them as the image's main colours.
When the user message names the brand's fonts, set any headline or title in the heading font and any other words in the body font, naming the typeface in the prompt.`;

    const sent = () => {
      const [params] = mockParse.mock.calls[0] as unknown as [
        { messages: { content: string }[] }
      ];
      return {
        system: params.messages[0].content,
        user: params.messages[1].content,
      };
    };

    it.each([
      ['no count', () => service.generatePromptForPicture('p', 's')],
      ['a count of zero', () => service.generatePromptForPicture('p', 's', 0)],
    ])('sends today\'s exact prompt with %s', async (_case, call) => {
      await call();

      expect(sent()).toEqual({
        system: TODAY_SYSTEM,
        user: 'prompt: p\nRender in this style: s',
      });
    });

    it('sends today\'s exact user message without a style', async () => {
      await service.generatePromptForPicture('p', undefined, 0);

      expect(sent().user).toBe('prompt: p');
    });

    it('keeps every rule of today\'s prompt and adds the reference rules after them', async () => {
      await service.generatePromptForPicture('p', 's', 2);

      expect(sent().system.startsWith(TODAY_SYSTEM + '\n')).toBe(true);
    });

    it('says how the images are numbered', async () => {
      await service.generatePromptForPicture('p', 's', 2);

      expect(sent().system).toMatch(/numbered from 1 in the order given/i);
    });

    // FR-008: a reference is named by its number in whatever form the user
    // wrote it, and the image, not the prompt, says what it looks like.
    it('names a reference by its number instead of describing it', async () => {
      await service.generatePromptForPicture('p', 's', 2);
      const { system } = sent();

      expect(system).toMatch(/never describe that subject's appearance/i);
      expect(system).toContain('"image 2"');
      expect(system).toContain('«الصورة 2»');
      expect(system).toContain('«الصورة ٢»');
      expect(system).toContain('«الصورة الثانية»');
      expect(system).toContain('"the second picture"');
    });

    // Today's no-text rules ban logos and lettering the user did not ask for;
    // a logo the user brings in as a reference is not one of those.
    it('keeps what a reference carries out of the no-text rules', async () => {
      await service.generatePromptForPicture('p', 's', 2);

      expect(sent().system).toMatch(
        /any logo, label or lettering it already carries, which the no-text rules above never remove/i
      );
    });

    it('uses a reference the description does not mention for what it implies', async () => {
      await service.generatePromptForPicture('p', 's', 2);

      expect(sent().system).toMatch(/does not mention/i);
    });

    // The improver can't see how a reference sets its headline, and told only
    // to place the words it invented a card on the counter for them.
    it('sets new words the way a reference it copies sets its own', async () => {
      await service.generatePromptForPicture('p', 's', 2);

      expect(sent().system).toMatch(
        /the way that reference sets its own, not on a new object/i
      );
    });

    it('leaves that rule out of a request without references', async () => {
      await service.generatePromptForPicture('p', 's', 0);

      expect(sent().system).not.toMatch(/the way that reference sets its own/i);
    });

    it('tells the model how many references there are', async () => {
      await service.generatePromptForPicture('p', 's', 2);

      expect(sent().user).toBe(
        'prompt: p\nRender in this style: s\nReference images: 2'
      );
    });

    // A brand's logo and examples go along as references after the user's
    // own, so the improver, which sees none of them, is told which numbers are
    // the brand's, and the colours and fonts as words (spec 053, research R6).
    describe('with a brand', () => {
      const brand: BrandBlock = {
        logo: 3,
        examples: [4, 5],
        colours: ['#B5542C'],
        headingFont: 'Tajawal',
        bodyFont: 'Inter',
      };

      // The media service hands on undefined when no brand was picked, and a
      // brand whose kit is empty sends nothing at all.
      it.each([
        ['no brand', undefined],
        ['a brand that sends nothing', { examples: [], colours: [] }],
      ])("sends today's exact prompt with %s", async (_case, block) => {
        await service.generatePromptForPicture('p', 's', 0, block);

        expect(sent()).toEqual({
          system: TODAY_SYSTEM,
          user: 'prompt: p\nRender in this style: s',
        });
      });

      it('leaves the reference rules last without a brand', async () => {
        await service.generatePromptForPicture('p', 's', 2, undefined);
        const { system, user } = sent();

        expect(system).toMatch(/not on a new object\.$/);
        expect(system).not.toMatch(/brand/i);
        expect(user).toBe(
          'prompt: p\nRender in this style: s\nReference images: 2'
        );
      });

      it('adds the brand rules after the reference rules', async () => {
        await service.generatePromptForPicture('p', 's', 5, brand);
        const { system } = sent();

        expect(system.startsWith(TODAY_SYSTEM + '\n')).toBe(true);
        expect(system).toMatch(
          /not on a new object\.\nThe image is for a brand/
        );
      });

      // With an example along, the logo's place follows this image's layout,
      // which may not be the example's (the maintainer, 2026-11-12).
      it('shows the logo once, exactly as given, wherever it fits the layout', async () => {
        await service.generatePromptForPicture('p', 's', 5, brand);
        const { system } = sent();

        expect(system).toMatch(/show that logo once, exactly as given/i);
        expect(system).toMatch(/wherever it fits this image's layout/i);
        expect(system).toMatch(/by its image number instead of describing it/i);
      });

      // Today's no-text rule strips logos when the user mentions no words,
      // which would take the brand's own off its post.
      it("spares the brand's own logo, and only it, from the no-text rules", async () => {
        await service.generatePromptForPicture('p', 's', 5, brand);
        const { system } = sent();

        expect(system).toMatch(/the one logo the no-text rules above allow/i);
        expect(system).toMatch(
          /they never remove it, and still forbid any other/i
        );
      });

      // Told to follow the examples' layout beside the rules above, which ask
      // for a scene, a vantage point and the lighting, the rewrite described
      // its own layout in 5 samples of 5 (spec 056, research R1); told to
      // follow it always, a vacancy came back as the programme template.
      it("follows the example's design only for its kind of post, never its subject or words", async () => {
        await service.generatePromptForPicture('p', 's', 5, brand);
        const { system } = sent();

        expect(system).toMatch(
          /First decide, and answer in the sendExample field, whether this description is the same kind of post as the example/
        );
        expect(system).toMatch(
          /keeping its layout, its places for words and its kind of imagery, with this image's own subject and words, never the example's own/
        );
        // The rules above ask for a scene, a vantage point and the lighting:
        // followed, the example got one clause (research R1)
        expect(system).toMatch(
          /naming that place\. Write no layout, composition, setting, palette, lighting or camera of your own, whatever the lines above ask for\./
        );
        expect(system).not.toMatch(/follow their layout/i);
      });

      // As the image's main colours, a colour the example never uses became
      // its palette (spec 056, FR-002).
      it('uses the colours as the example does and sets the words in the named typefaces', async () => {
        await service.generatePromptForPicture('p', 's', 5, brand);
        const { system } = sent();

        expect(system).toMatch(/they appear as the example uses them/i);
        expect(system).not.toMatch(/use them as the image's main colours/i);
        expect(system).toMatch(/headline or title in the heading font/i);
        expect(system).toMatch(/any other words in the body font/i);
      });

      it("uses the colours as the image's main colours when no example goes along", async () => {
        await service.generatePromptForPicture('p', 's', 0, {
          examples: [],
          colours: ['#B5542C'],
        });

        expect(sent().system).toMatch(/use them as the image's main colours/i);
      });

      it("names the brand's images by number, and its colours and fonts", async () => {
        await service.generatePromptForPicture('p', 's', 5, brand);

        expect(sent().user).toBe(
          [
            'prompt: p',
            'Render in this style: s',
            'Reference images: 5',
            'Brand logo: image 3',
            'Brand example: image 4',
            'Brand example: image 5',
            'Brand colours: #B5542C',
            'Brand heading font: Tajawal',
            'Brand body font: Inter',
          ].join('\n')
        );
      });

      // What did not go along is never mentioned, so the improver can't ask
      // for a logo or a typeface it was never given.
      it.each([
        [
          'a logo and no examples',
          1,
          { logo: 1, examples: [], colours: [] },
          'Reference images: 1\nBrand logo: image 1',
        ],
        [
          'colours only',
          0,
          { examples: [], colours: ['#B5542C', '#1F3A5F'] },
          'Brand colours: #B5542C, #1F3A5F',
        ],
        [
          'a heading font only',
          0,
          { examples: [], colours: [], headingFont: 'Tajawal' },
          'Brand heading font: Tajawal',
        ],
      ])(
        'names only what goes along with %s',
        async (_case, references, block, lines) => {
          await service.generatePromptForPicture('p', 's', references, block);
          const { system, user } = sent();

          expect(system).toMatch(/The image is for a brand/);
          expect(user).toBe(`prompt: p\nRender in this style: s\n${lines}`);
        }
      );

      it('adds the brand rules straight after the rules of today with no references', async () => {
        await service.generatePromptForPicture('p', 's', 0, {
          examples: [],
          colours: ['#B5542C'],
        });

        expect(
          sent().system.startsWith(TODAY_SYSTEM + '\nThe image is for a brand')
        ).toBe(true);
      });

      // Only an example changes the request: a kit of a logo, colours and
      // fonts sends today's, and its rewrite comes back as it was parsed
      // (spec 056, FR-005, SC-003).
      it("sends today's exact request for a logo, colours and fonts with no example", async () => {
        mockParse.mockResolvedValue({
          choices: [
            { message: { parsed: { inImageText: '', prompt: 'A post.' } } },
          ],
        });

        const prompt = await service.generatePromptForPicture('p', 's', 1, {
          logo: 1,
          examples: [],
          colours: ['#1C7E6C'],
          headingFont: 'Inter',
          bodyFont: 'Inter',
        });

        expect(sent()).toEqual({
          system: [TODAY_SYSTEM, TODAY_REFERENCE_RULES, TODAY_BRAND_RULES].join(
            '\n'
          ),
          user: [
            'prompt: p',
            'Render in this style: s',
            'Reference images: 1',
            'Brand logo: image 1',
            'Brand colours: #1C7E6C',
            'Brand heading font: Inter',
            'Brand body font: Inter',
          ].join('\n'),
        });
        expect(prompt).toEqual({ prompt: 'A post.', dropExample: false });
      });
    });

    // The rewrite sees the brand's logo and example, and decides first whether
    // the description is the example's kind of post. Never seeing it, it wrote
    // a scene of its own (spec 056, research R1 to R3); told to follow it
    // always, a vacancy came back as the programme template; told to take only
    // its look, the image model still copied whatever the prompt left open, as
    // it receives the example. So another kind of post never sends it, and its
    // feel goes in words (the 2026-11-12 renders, rounds 1 to 6). One example
    // goes along, here after the logo.
    describe('with a brand example', () => {
      const BRAND_EXAMPLE_RULES = `The image is for a brand, and the user message names the parts of the brand's kit that go along: only those apply, and they decide how the brand's images are used.
You can see the brand's images, attached in the order of their image numbers.
When the user message names a reference image as the brand's logo, show that logo once, exactly as given, wherever it fits this image's layout, and name it by its image number instead of describing it. It is the one logo the no-text rules above allow: they never remove it, and still forbid any other.
When the user message names a reference image as the brand's example, it is a post the brand has published. First decide, and answer in the sendExample field, whether this description is the same kind of post as the example: another post of its sort, such as another programme for a programme post or another product shot for a product shot.
If it is (sendExample true), the image model receives the example: say that the image follows the design of the example image by its number, keeping its layout, its places for words and its kind of imagery, with this image's own subject and words, never the example's own, and put each word in the example's matching place, naming that place. Write no layout, composition, setting, palette, lighting or camera of your own, whatever the lines above ask for.
If it isn't (sendExample false), the image model never receives the example, so never mention it or its image number: describe the brand's feel in words instead, naming each part as you see it in the example: its background, how it uses colour, its type style and weight, its visual style (a photograph, an illustration or a flat graphic) and its finish. Take nothing else from it: lay the image out for its own subject, choose the imagery this subject calls for and describe it, or say the image has none beyond its words and simple shapes, and say how each word is set.
Every word in the inImageText field appears in the prompt, quoted and exactly as written. Never leave one out.
When the user message names the brand's colours, they appear as the example uses them.
When the user message names the brand's fonts, set any headline or title in the heading font and any other words in the body font, naming the typeface in the prompt.`;

      const logo = {
        data: Buffer.from('the logo'),
        mime: 'image/png' as const,
      };
      const example = {
        data: Buffer.from('the example'),
        mime: 'image/jpeg' as const,
      };
      const block: BrandBlock = {
        logo: 1,
        examples: [2],
        colours: ['#1C7E6C'],
        headingFont: 'Inter',
        bodyFont: 'Inter',
        pictures: { logo, example },
      };
      const picture = (image: typeof logo | typeof example) => ({
        type: 'image_url',
        image_url: {
          url: `data:${image.mime};base64,${image.data.toString('base64')}`,
          detail: 'high',
        },
      });
      const answer = (parsed: Record<string, unknown>) =>
        mockParse.mockResolvedValue({ choices: [{ message: { parsed } }] });
      const schemaOf = () =>
        (mockParse.mock.calls[0][0] as any).response_format.json_schema.schema;

      it('sends the example rules in place of the brand rules, after the reference rules', async () => {
        await service.generatePromptForPicture('p', 's', 2, block);
        const { system } = sent();

        expect(system).toBe(
          [TODAY_SYSTEM, TODAY_REFERENCE_RULES, BRAND_EXAMPLE_RULES].join('\n')
        );
        expect(system).not.toMatch(/use them as the image's main colours/i);
      });

      it("sends today's user message, then the logo and the example to see", async () => {
        await service.generatePromptForPicture('p', 's', 2, block);

        expect(sent().user).toEqual([
          {
            type: 'text',
            text: [
              'prompt: p',
              'Render in this style: s',
              'Reference images: 2',
              'Brand logo: image 1',
              'Brand example: image 2',
              'Brand colours: #1C7E6C',
              'Brand heading font: Inter',
              'Brand body font: Inter',
              "The brand's images follow in order, image 1 first.",
            ].join('\n'),
          },
          picture(logo),
          picture(example),
        ]);
      });

      it('shows the example alone when the kit has no logo', async () => {
        await service.generatePromptForPicture('p', 's', 1, {
          examples: [1],
          colours: [],
          pictures: { example },
        });

        expect(sent().user).toEqual([
          {
            type: 'text',
            text: [
              'prompt: p',
              'Render in this style: s',
              'Reference images: 1',
              'Brand example: image 1',
              "The brand's images follow in order, image 1 first.",
            ].join('\n'),
          },
          picture(example),
        ]);
      });

      // Decided before the words and the prompt are written, as inImageText is
      // resolved before the prompt
      it('asks first whether the example goes to the image model', async () => {
        await service.generatePromptForPicture('p', 's', 2, block);
        const { properties, required } = schemaOf();

        expect(Object.keys(properties)).toEqual([
          'sendExample',
          'inImageText',
          'prompt',
        ]);
        expect(required).toContain('sendExample');
        expect(properties.sendExample.type).toBe('boolean');
        expect(properties.sendExample.description).toBe(
          "True when this description is the same kind of post as the brand's example, so the image model receives it; false for any other kind of post."
        );
      });

      it('asks nothing about an example when the kit sends none', async () => {
        await service.generatePromptForPicture('p', 's', 1, {
          logo: 1,
          examples: [],
          colours: [],
        });

        expect(Object.keys(schemaOf().properties)).toEqual([
          'inImageText',
          'prompt',
        ]);
      });

      // Asked to say it, the rewrite said it in 1 of 2 round 2 prompts, and
      // the image without it filled the example's cards with words nobody
      // asked for, so the code adds it (research R2, FR-004). The number is
      // the example's in the render.
      it.each([
        ['after the logo', 2, block, 2],
        [
          'with no logo',
          1,
          { examples: [1], colours: [], pictures: { example } },
          1,
        ],
      ])(
        'keeps the example for its kind of post and ends with the sentence that leaves the empty places out, %s',
        async (_case, references, kit, n) => {
          answer({
            sendExample: true,
            inImageText: '"Apply now"',
            prompt: 'A post.',
          });

          await expect(
            service.generatePromptForPicture('p', 's', references, kit)
          ).resolves.toEqual({
            prompt: `A post. Any place for words in the design of image ${n} that this prompt gives no words for, such as a label, a card, a panel or a button, is left out of the image: never drawn empty, and never filled with other words.`,
            dropExample: false,
          });
        }
      );

      // The image model copies what it receives: another kind of post gets
      // the example's feel in the prompt's words, and nothing about it after
      it('drops the example for another kind of post, with no sentence about it', async () => {
        answer({
          sendExample: false,
          inImageText: '"We\'re hiring"',
          prompt: 'A post.',
        });

        await expect(
          service.generatePromptForPicture('p', 's', 2, block)
        ).resolves.toEqual({ prompt: 'A post.', dropExample: true });
      });

      // Empty is the media service's cue to send the user's own words, with
      // the example as before: without a prompt to carry the feel in words,
      // the example is the only part of the look left (code review).
      it.each([
        ['nothing was parsed', {}],
        [
          'the prompt is empty though it said to drop it',
          { sendExample: false, prompt: '' },
        ],
      ])(
        'returns an empty prompt and keeps the example when %s',
        async (_case, parsed) => {
          answer(parsed);

          await expect(
            service.generatePromptForPicture('p', 's', 2, block)
          ).resolves.toEqual({ prompt: '', dropExample: false });
        }
      );

      // Told the image model won't receive it, the rewrite could still name
      // it: a prompt that points at an image the render lacks keeps it
      // (code review).
      it.each([
        ['image 2', 'A post in the style of image 2.'],
        ['Image 2', 'Image 2 sets the palette for a post.'],
      ])(
        'keeps the example when a prompt that drops it still names %s',
        async (_case, prompt) => {
          answer({ sendExample: false, inImageText: '', prompt });

          await expect(
            service.generatePromptForPicture('p', 's', 2, block)
          ).resolves.toEqual({
            prompt: `${prompt} Any place for words in the design of image 2 that this prompt gives no words for, such as a label, a card, a panel or a button, is left out of the image: never drawn empty, and never filled with other words.`,
            dropExample: false,
          });
        }
      );

      it('drops the example when the prompt names only other numbers, such as image 20', async () => {
        answer({
          sendExample: false,
          inImageText: '',
          prompt:
            'A post with 20 icons, image 20 style, and image 1 at the top.',
        });

        await expect(
          service.generatePromptForPicture('p', 's', 2, block)
        ).resolves.toEqual({
          prompt:
            'A post with 20 icons, image 20 style, and image 1 at the top.',
          dropExample: true,
        });
      });
    });
  });
});

// An edit asks for a change to an image that already exists. Rewritten the way
// a generation is, as a scene, the change would come back as a new picture
// (feature 031-ai-image-references-edit, research R7).
describe('OpenaiService.generateEditPrompt', () => {
  beforeEach(() => {
    mockParse.mockReset();
    mockParse.mockResolvedValue({ choices: [{ message: { parsed: {} } }] });
  });

  const sent = () => {
    const [params] = mockParse.mock.calls[0] as unknown as [
      {
        model: string;
        reasoning_effort: string;
        temperature?: number;
        messages: { content: string }[];
        response_format: {
          json_schema: { schema: { properties: Record<string, unknown> } };
        };
      }
    ];
    return {
      params,
      system: params.messages[0].content,
      user: params.messages[1].content,
    };
  };

  // The remedies generatePromptForPicture needed hold here too: several
  // constraints at once, and the words to print decided before the
  // instruction is written against them.
  it('runs gpt-5.6-luna with low reasoning, resolving the words to print first', async () => {
    await service.generateEditPrompt('اجعل الخلفية بيضاء', 1);
    const { params } = sent();

    expect(params.model).toBe('gpt-5.6-luna');
    expect(params.reasoning_effort).toBe('low');
    expect(params).not.toHaveProperty('temperature');
    expect(
      Object.keys(params.response_format.json_schema.schema.properties)
    ).toEqual(['inImageText', 'prompt']);
  });

  it('sends the change verbatim, with how many images there are', async () => {
    await service.generateEditPrompt('اجعل الخلفية بيضاء', 1);

    expect(sent().user).toBe(
      'change: اجعل الخلفية بيضاء\nImages: 1, image 1 is the image being edited.'
    );
  });

  it('asks for the change and only the change', async () => {
    await service.generateEditPrompt('اجعل الخلفية بيضاء', 1);
    const { system } = sent();

    expect(system).toMatch(/only the change/i);
    expect(system).toMatch(/never describe a new scene/i);
  });

  it('keeps everything else as it is', async () => {
    await service.generateEditPrompt('اجعل الخلفية بيضاء', 1);
    const { system } = sent();

    expect(system).toMatch(/everything else/i);
    expect(system).toMatch(/composition/i);
    expect(system).toMatch(/faces/i);
    expect(system).toMatch(/existing text/i);
    expect(system).toMatch(/colours/i);
    expect(system).toMatch(/framing/i);
  });

  // It shares the words-to-print rule with the generation's prompt and nothing
  // else: the generation's scene rule would redraw the picture, and its no-text
  // rule would strip the lettering and logos the image already carries.
  it('carries none of the generation\'s scene or no-text rules', async () => {
    await service.generateEditPrompt('اجعل الخلفية بيضاء', 1);
    const { system } = sent();

    expect(system).not.toMatch(/concrete scene/i);
    expect(system).not.toMatch(/must contain no text/i);
  });

  // An edit keeps an image's existing text, so where a generation's words sit
  // is no rule of its own. Pinned whole: this prompt shares its words rule with
  // the generation's, and a change made for one must not reach the other.
  it("sends its exact prompt, untouched by the generation's rules for placing words", async () => {
    await service.generateEditPrompt('اجعل الخلفية بيضاء', 1);

    expect(sent().system)
      .toBe(`You rewrite a change a user asks for into one instruction for an AI image editing model.
The editing model receives the image to edit as image 1 and any images the user added to the edit as image 2 onwards, in the order given; the user message says how many.
Return one instruction, in English regardless of the request's language.
State the change and only the change, and say that everything else stays exactly as it is: the composition, the subjects and their faces, any existing text, the colours and the framing. Never describe a new scene.
When the user asks for words to appear in the image, first decide which words those are: only what would be printed on the sign, banner, label or product. What the object is, where it is and who it is for describes the scene and never appears in the image; when the user did not quote the words, take the shortest span of the user's own words that reads as the copy, exactly as written — never a synonym or a tidier phrasing. Name them in the inImageText field.
Carry those words into the prompt verbatim, inside quotation marks, in their original script and spelling — never translate, transliterate, shorten or correct them — and say where in the scene they appear.
When the change points to one of the images, by number in any script ("image 2", «الصورة 2», «الصورة ٢») or by ordinal («الصورة الثانية», "the second picture"), write "the … in image 2" and never describe that subject's appearance: the image supplies it, together with any logo, label or lettering it already carries.`);
  });

  it('keeps the words to print verbatim, in their own script', async () => {
    await service.generateEditPrompt('غير اللافتة إلى «خصم 30%»', 1);
    const { system } = sent();

    expect(system).toMatch(/verbatim/i);
    expect(system).toMatch(/original script/i);
    expect(system).toMatch(/never translate/i);
    expect(system).toMatch(/inImageText field/);
  });

  // The images added to an edit are numbered from 2, as their thumbnails are,
  // and the image supplies what they look like.
  it('names an added image by its number instead of describing it', async () => {
    await service.generateEditPrompt('ضع الشعار من الصورة 2 على الكوب', 2);
    const { system } = sent();

    expect(system).toMatch(/image 1/);
    expect(system).toMatch(/never describe that subject's appearance/i);
    expect(system).toContain('"image 2"');
    expect(system).toContain('«الصورة 2»');
    expect(system).toContain('«الصورة ٢»');
    expect(system).toContain('«الصورة الثانية»');
    expect(system).toContain('"the second picture"');
  });

  it('returns the rewritten instruction', async () => {
    mockParse.mockResolvedValue({
      choices: [
        {
          message: {
            parsed: {
              inImageText: '',
              prompt: 'Make the background plain white; keep everything else.',
            },
          },
        },
      ],
    });

    await expect(
      service.generateEditPrompt('اجعل الخلفية بيضاء', 1)
    ).resolves.toBe('Make the background plain white; keep everything else.');
  });

  // Empty is the caller's cue to send the user's own words instead.
  it('returns an empty string when nothing was parsed', async () => {
    await expect(
      service.generateEditPrompt('اجعل الخلفية بيضاء', 1)
    ).resolves.toBe('');
  });

  // An edit takes the brand's logo alone, after the images the user added: the
  // image being changed already carries the look, so the examples never go
  // with it (spec 053, research R6).
  describe('with a brand', () => {
    const brand: BrandBlock = {
      logo: 3,
      examples: [],
      colours: ['#B5542C'],
      headingFont: 'Tajawal',
      bodyFont: 'Inter',
    };

    it("names the logo's number and nothing else of the kit", async () => {
      await service.generateEditPrompt('اجعل الخلفية بيضاء', 3, brand);

      expect(sent().user).toBe(
        'change: اجعل الخلفية بيضاء\nImages: 3, image 1 is the image being edited.\nBrand logo: image 3'
      );
    });

    it('puts the logo on the image once, as given, unless it already shows it', async () => {
      await service.generateEditPrompt('اجعل الخلفية بيضاء', 3, brand);
      const { system } = sent();

      expect(system).toMatch(
        /lettering it already carries\.\nWhen the user message names one of the images as the brand's logo/
      );
      expect(system).toMatch(/puts that logo on the image being edited once/i);
      expect(system).toMatch(/exactly as given/i);
      expect(system).toMatch(/where a brand's own post carries it/i);
      expect(system).toMatch(/unless that image already shows it/i);
      expect(system).toMatch(/by its image number instead of describing it/i);
      expect(system).not.toMatch(/font/i);
    });

    it.each([
      ['no brand', undefined],
      [
        'a brand without a logo',
        { examples: [], colours: ['#B5542C'], headingFont: 'Tajawal' },
      ],
    ])('sends exactly what it sends today with %s', async (_case, block) => {
      await service.generateEditPrompt('اجعل الخلفية بيضاء', 1);
      await service.generateEditPrompt('اجعل الخلفية بيضاء', 1, block);
      const [[today], [withBlock]] = mockParse.mock.calls as unknown as [
        { messages: unknown }
      ][];

      expect(withBlock.messages).toEqual(today.messages);
    });
  });
});

// gpt-image-2.5-sunburst is current and deliberately pinned to `high`: 2.5
// re-based its quality labels, so `high` is the render budget — and the price
// — that gpt-image-2 `medium` was, `medium` is a quarter of it, and `auto` is
// whatever OpenAI picks. The pricing ladder is built on this number; the model
// migration must not touch it.
describe('OpenaiService.generateImage', () => {
  beforeEach(() => mockImagesGenerate.mockClear());

  it('stays on gpt-image-2.5-sunburst at high quality', async () => {
    expect(await service.generateImage('a pomegranate')).toBe('B64');
    expect(mockImagesGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gpt-image-2.5-sunburst',
        quality: 'high',
        size: '1024x1024',
      })
    );
  });

  it('switches to a vertical canvas when asked', async () => {
    await service.generateImage('a pomegranate', true);
    expect(mockImagesGenerate).toHaveBeenCalledWith(
      expect.objectContaining({ size: '1024x1536' })
    );
  });
});

// Slide and modal renders ask for the exact frame: the 2.5 models take
// arbitrary WIDTHxHEIGHT (both divisible by 16, between 1:3 and 3:1), unlike
// the fixed sizes the legacy post-image path uses. moderation stays 'low' —
// the default filter's false positives on benign festival scenes are what
// killed the ideogram renderer.
describe('OpenaiService.generateImageAtSize', () => {
  beforeEach(() => mockImagesGenerate.mockClear());

  it('renders gpt-image-2.5-sunburst at the requested size in high quality', async () => {
    await service.generateImageAtSize('a scene', '1088x1920');
    expect(mockImagesGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'gpt-image-2.5-sunburst',
        size: '1088x1920',
        quality: 'high',
        moderation: 'low',
        output_format: 'jpeg',
      })
    );
  });

  it('returns the image as raw bytes', async () => {
    const buffer = await service.generateImageAtSize('a scene', '1920x1088');
    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.equals(Buffer.from('B64', 'base64'))).toBe(true);
  });

  // A silently empty buffer here surfaces three frames later as a storage
  // driver's "Unsupported file type" — reporting an upstream provider problem
  // as a storage problem. Fail at the source instead, with the response body
  // attached, mirroring FalService's equivalent guard.
  it('throws when the model returns no image', async () => {
    mockImagesGenerate.mockResolvedValueOnce({ data: [{}] });
    await expect(
      service.generateImageAtSize('a scene', '1088x1920')
    ).rejects.toThrow(/returned no image/);
  });
});

// References and edits render through the edit endpoint, which takes the
// images as files. "image N" in the prompt is the N-th file, so the order is
// the numbering the user sees (feature 031-ai-image-references-edit,
// research R1).
describe('OpenaiService.editImageAtSize', () => {
  const png = Buffer.from('PNG-BYTES');
  const jpg = Buffer.from('JPG-BYTES');
  const inputs = [
    { data: png, mime: 'image/png' as const },
    { data: jpg, mime: 'image/jpeg' as const },
  ];

  beforeEach(() => {
    mockImagesEdit.mockClear();
    mockToFile.mockClear();
  });

  const body = () => mockImagesEdit.mock.calls[0][0];

  it('renders on the same model, quality and format as a plain render', async () => {
    await service.editImageAtSize('p', '1024x1280', inputs);

    expect(body()).toMatchObject({
      prompt: 'p',
      model: 'gpt-image-2.5-sunburst',
      size: '1024x1280',
      quality: 'high',
      output_format: 'jpeg',
    });
  });

  it('sends the inputs as files named by their number, in order', async () => {
    await service.editImageAtSize('p', '1024x1280', inputs);

    expect(body().image).toEqual([
      { data: png, name: 'image-1.png', type: 'image/png' },
      { data: jpg, name: 'image-2.jpg', type: 'image/jpeg' },
    ]);
  });

  // Gate G1: the edit endpoint accepts moderation although the SDK types it
  // for generations only, so references and edits get the same 'low' a plain
  // render has. input_fidelity is ignored by 2.x and is not sent.
  it('sends moderation low and no input fidelity', async () => {
    await service.editImageAtSize('p', '1024x1280', inputs);

    expect(body().moderation).toBe('low');
    expect(body()).not.toHaveProperty('input_fidelity');
  });

  it('returns the image as raw bytes', async () => {
    const buffer = await service.editImageAtSize('p', '1024x1280', inputs);

    expect(buffer.equals(Buffer.from('EDITB64', 'base64'))).toBe(true);
  });

  // As for a plain render: an empty answer must fail here, where the credit
  // can still be refunded, not as a storage error three steps later.
  it('throws when the model returns no image', async () => {
    mockImagesEdit.mockResolvedValueOnce({ data: [{}] });

    await expect(
      service.editImageAtSize('p', '1024x1280', inputs)
    ).rejects.toThrow(/returned no image/);
  });
});

// A shared style clause applied to every slide is the mechanism that stops a
// deck looking like four unrelated stock images, so it has to survive as a
// first-class field rather than prose inside each slide's prompt.
describe('OpenaiService.generateSlidesFromText', () => {
  beforeEach(() => {
    mockParse.mockReset();
    mockParse.mockResolvedValue({ choices: [{ message: { parsed: {} } }] });
  });

  const schemaOf = () =>
    (mockParse.mock.calls[0][0] as any).response_format.json_schema.schema;

  const systemOf = () => (mockParse.mock.calls[0][0] as any).messages[0].content;

  it('asks for a top-level styleGuide alongside the slides', async () => {
    await service.generateSlidesFromText('a script', {
      slides: 4,
      wordsPerSlide: 20,
    });
    expect(Object.keys(schemaOf().properties)).toEqual(
      expect.arrayContaining(['styleGuide', 'slides'])
    );
  });

  it('does not ask the planner for image prompts', async () => {
    await service.generateSlidesFromText('a script', {
      slides: 4,
      wordsPerSlide: 20,
    });
    expect(Object.keys(schemaOf().properties.slides.items.properties)).toEqual([
      'text',
    ]);
  });

  it('passes the slide count and word budget into the system prompt', async () => {
    await service.generateSlidesFromText('a script', {
      slides: 6,
      wordsPerSlide: 20,
    });
    expect(systemOf()).toContain('6');
    expect(systemOf()).toContain('20');
  });

  // The caption treatment (D21) makes the gradient unnecessary, and asking for
  // it per-slide in prose was applied unevenly across a deck.
  it('no longer asks images for a dark gradient', async () => {
    await service.generateSlidesFromText('a script', {
      slides: 4,
      wordsPerSlide: 20,
    });
    expect(systemOf().toLowerCase()).not.toContain('gradient');
  });

  it('returns an empty storyboard rather than throwing when every attempt fails', async () => {
    mockParse.mockRejectedValue(new Error('boom'));
    expect(
      await service.generateSlidesFromText('a script', {
        slides: 4,
        wordsPerSlide: 20,
      })
    ).toEqual({ styleGuide: '', slides: [] });
  });

  // Language drift fix: at zero reasoning luna randomly botched the relative
  // "same language as the user's input" (English and Arabic prompts both came
  // back Spanish or Hindi). Pinned here: buy back 'low' reasoning, and resolve
  // the language into an explicit field emitted before any slide text.
  describe('output language anchoring', () => {
    const plan = () =>
      service.generateSlidesFromText('a script', {
        slides: 4,
        wordsPerSlide: 20,
      });

    it('runs gpt-5.6-luna with low reasoning', async () => {
      await plan();
      const [params] = mockParse.mock.calls[0] as unknown as [
        { model: string; reasoning_effort: string; temperature?: number }
      ];
      expect(params.model).toBe('gpt-5.6-luna');
      expect(params.reasoning_effort).toBe('low');
      expect(params).not.toHaveProperty('temperature');
    });

    // Structured outputs emit fields in schema property order, so first place
    // is what makes the language a decision the slides can anchor to rather
    // than an afterthought written below them.
    it('asks for the language as the first field of the schema', async () => {
      await plan();
      expect(Object.keys(schemaOf().properties)[0]).toBe('language');
    });

    // "Mainly written in" is what handles mixed-language prompts, and the
    // explicit-request escape is what keeps "make a video in Arabic about X"
    // typed in English working.
    it('derives the language from the prompt, honouring an explicit request', async () => {
      await plan();
      const description = schemaOf().properties.language.description;
      expect(description).toMatch(/mainly/i);
      expect(description).toMatch(/explicitly/i);
    });

    it('ties each slide text to the named language field', async () => {
      await plan();
      expect(
        schemaOf().properties.slides.items.properties.text.description
      ).toMatch(/language field/i);
    });

    // The relative phrasing was the bug — it must not come back.
    it('no longer asks for "the same language as the user\'s input"', async () => {
      await plan();
      const everywhere = JSON.stringify(mockParse.mock.calls[0][0]);
      expect(everywhere).not.toMatch(/same language as/i);
    });
  });
});

describe('OpenaiService.generateImagePromptsForSlides', () => {
  beforeEach(() => {
    mockParse.mockReset();
    mockParse.mockResolvedValue({ choices: [{ message: { parsed: {} } }] });
  });

  it('asks for English prompts describing subject only', async () => {
    mockParse.mockResolvedValue({
      choices: [{ message: { parsed: { prompts: ['a brass tray', 'a lantern'] } } }],
    });
    const prompts = await service.generateImagePromptsForSlides(
      ['أهلاً', 'مرحباً'],
      'warm cinematic',
      'a ramadan offer'
    );
    expect(prompts).toEqual(['a brass tray', 'a lantern']);
  });

  // A short or long array would silently misalign images against slides, so the
  // length is pinned by index rather than trusted.
  it('falls back to the slide text for any prompt the model omitted', async () => {
    mockParse.mockResolvedValue({
      choices: [{ message: { parsed: { prompts: ['a brass tray'] } } }],
    });
    expect(
      await service.generateImagePromptsForSlides(
        ['one', 'two'],
        'warm cinematic',
        'a ramadan offer'
      )
    ).toEqual(['a brass tray', 'two']);
  });

  it('falls back entirely when the call fails', async () => {
    mockParse.mockRejectedValue(new Error('boom'));
    expect(
      await service.generateImagePromptsForSlides(['one', 'two'], 'warm', 't')
    ).toEqual(['one', 'two']);
  });

  // A slide's spoken line often never repeats the video's topic — the deck
  // about Riyadh Season had lines that only said "luxury cars for visitors" —
  // so the writer needs the topic to set every scene in the right place.
  it('passes the video topic to the model', async () => {
    await service.generateImagePromptsForSlides(
      ['one'],
      'warm cinematic',
      'فيديو عن موسم الرياض بالسعودية'
    );
    expect((mockParse.mock.calls[0][0] as any).messages[1].content).toContain(
      'فيديو عن موسم الرياض بالسعودية'
    );
  });

  // Abstracting «موسم الرياض» into "a grand festival" is what made every deck
  // look like anonymous stock footage.
  it('tells the model to keep proper nouns and write concrete scenes', async () => {
    await service.generateImagePromptsForSlides(['one'], 'warm', 't');
    const system = (mockParse.mock.calls[0][0] as any).messages[0].content;
    expect(system).toMatch(/proper nouns/i);
    expect(system).toMatch(/vantage/i);
  });

});

// The recovery path for a provider content flag: keep the scene, drop what the
// checker rejects. Empty on failure so the caller can give up cleanly instead
// of paying for a render that will be flagged again.
describe('OpenaiService.rewriteFlaggedPrompt', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    mockParse.mockReset();
    mockParse.mockResolvedValue({ choices: [{ message: { parsed: {} } }] });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => logSpy.mockRestore());

  it('returns the rewritten prompt', async () => {
    mockParse.mockResolvedValue({
      choices: [{ message: { parsed: { prompt: 'an athlete on stage' } } }],
    });
    expect(
      await service.rewriteFlaggedPrompt('a football star on stage')
    ).toBe('an athlete on stage');
  });

  it('sends the flagged prompt as the user message', async () => {
    await service.rewriteFlaggedPrompt('a football star on stage');
    expect((mockParse.mock.calls[0][0] as any).messages[1].content).toBe(
      'a football star on stage'
    );
  });

  it('tells the model what a content checker rejects', async () => {
    await service.rewriteFlaggedPrompt('a football star on stage');
    expect((mockParse.mock.calls[0][0] as any).messages[0].content).toMatch(
      /real people/i
    );
  });

  // Shared with the slides renderer, whose prompts never carry in-image text —
  // but the image modal's do, and "return the prompt in English" on its own
  // would translate the Arabic a user asked to see on their banner while
  // sanitizing everything else.
  it('keeps quoted in-image text in its original script', async () => {
    await service.rewriteFlaggedPrompt('a banner reading "تخفيضات 50%"');
    const system = (mockParse.mock.calls[0][0] as any).messages[0].content;
    expect(system).toMatch(/original script/i);
    expect(system).toMatch(/never translate/i);
  });

  it('returns an empty string when the call fails', async () => {
    mockParse.mockRejectedValue(new Error('boom'));
    expect(
      await service.rewriteFlaggedPrompt('a football star on stage')
    ).toBe('');
  });

  it('returns an empty string when nothing was parsed', async () => {
    expect(
      await service.rewriteFlaggedPrompt('a football star on stage')
    ).toBe('');
  });
});

// Veo3's hygiene pass: English out regardless of the input language, no
// readable text anywhere in the scene, quoted dialogue kept verbatim. Empty on
// failure so the provider falls back to the raw prompt plus a static directive.
describe('OpenaiService.generateVideoPrompt', () => {
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    mockParse.mockReset();
    mockParse.mockResolvedValue({ choices: [{ message: { parsed: {} } }] });
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => logSpy.mockRestore());

  it('returns the rewritten prompt', async () => {
    mockParse.mockResolvedValue({
      choices: [{ message: { parsed: { prompt: 'a night market scene' } } }],
    });
    expect(await service.generateVideoPrompt('سوق ليلي في الرياض')).toBe(
      'a night market scene'
    );
  });

  it('sends the description as the user message', async () => {
    await service.generateVideoPrompt('a lantern festival');
    expect((mockParse.mock.calls[0][0] as any).messages[1].content).toBe(
      'a lantern festival'
    );
  });

  it('asks for English, bans readable text, and keeps dialogue and proper nouns', async () => {
    await service.generateVideoPrompt('a lantern festival');
    const system = (mockParse.mock.calls[0][0] as any).messages[0].content;
    expect(system).toMatch(/in English regardless/i);
    expect(system).toMatch(/never ask for readable text/i);
    expect(system).toMatch(/quoted dialogue/i);
    expect(system).toMatch(/proper nouns/i);
  });

  // The rewrite ships English to Veo, and Veo takes the spoken language from
  // the prompt text — so an Arabic description silently produced an English
  // narrator until the language was stated outright.
  it('ties any spoken audio to the language of the description', async () => {
    await service.generateVideoPrompt('a lantern festival');
    const system = (mockParse.mock.calls[0][0] as any).messages[0].content;
    expect(system).toMatch(/identify the language the user wrote in/i);
    expect(system).toMatch(/spoken audio must be in that language/i);
  });

  // Veo hard-stops at 8 seconds and letterboxes anything it reads as filmic,
  // which cost 17% of the frame to black bars on a 9:16 render.
  it('asks for one continuous shot that fills the frame', async () => {
    await service.generateVideoPrompt('a lantern festival');
    const system = (mockParse.mock.calls[0][0] as any).messages[0].content;
    expect(system).toMatch(/single continuous shot/i);
    expect(system).toMatch(/no cuts/i);
    expect(system).toMatch(/fill the entire frame/i);
    expect(system).toMatch(/letterbox/i);
  });

  it.each([
    ['none', /no spoken words and no music/i],
    ['ambient', /no spoken words/i],
    ['narration', /spoken voiceover/i],
  ])('states the %s audio intent', async (audio, expected) => {
    await service.generateVideoPrompt('a lantern festival', audio as any);
    expect((mockParse.mock.calls[0][0] as any).messages[0].content).toMatch(
      expected
    );
  });

  // Kept out of the shared reasoning-off table on purpose: this is the same
  // remedy generateSlidesFromText needed, and it is a pair. The rewrite holds
  // ten constraints at once and two of them pull against each other — the
  // prompt must be English while the speech tracks the user's language — which
  // is exactly what zero reasoning drops.
  it('runs gpt-5.6-luna with low reasoning', async () => {
    await service.generateVideoPrompt('a lantern festival');
    const [params] = mockParse.mock.calls[0] as unknown as [
      { model: string; reasoning_effort: string; temperature?: number }
    ];
    expect(params.model).toBe('gpt-5.6-luna');
    expect(params.reasoning_effort).toBe('low');
    expect(params).not.toHaveProperty('temperature');
  });

  // The model commits to the language field before writing the prompt, so a
  // field called just "language" anchored the whole rewrite to it — an Arabic
  // description came back as an Arabic prompt. The field has to be scoped to
  // speech, and the prompt field has to restate English, because the schema
  // descriptions are what the model actually reads.
  it('scopes the language field to speech and keeps the prompt English', async () => {
    await service.generateVideoPrompt('a lantern festival');
    const schema = JSON.stringify(
      (mockParse.mock.calls[0][0] as any).response_format
    );
    expect(schema).toMatch(/spokenLanguage/);
    expect(schema).toMatch(/written in English/i);
    expect(schema).not.toMatch(/"language"/);
  });

  // The first version named a subject shape and a camera move ("a tall upright
  // subject filling the height", "movement that rises"). Every render obeyed it
  // literally — Riyadh Season and Luxor Temple both came back as a rising shot
  // of a tall central structure. The rule may constrain the frame; it must not
  // choose the content.
  it('constrains the frame without dictating the subject or the camera move', async () => {
    await service.generateVideoPrompt('a lantern festival');
    const system = (mockParse.mock.calls[0][0] as any).messages[0].content;
    expect(system).not.toMatch(/tall upright subject/i);
    expect(system).not.toMatch(/movement that rises/i);
    expect(system).not.toMatch(/three or four/i);
    expect(system).toMatch(/let the scene decide/i);
  });

  it.each([
    ['vertical', /vertical 9:16/i],
    ['horizontal', /horizontal 16:9/i],
  ])('composes for a %s frame', async (output, expected) => {
    await service.generateVideoPrompt(
      'a lantern festival',
      'ambient',
      output as any
    );
    expect((mockParse.mock.calls[0][0] as any).messages[0].content).toMatch(
      expected
    );
  });

  it('defaults to a vertical frame', async () => {
    await service.generateVideoPrompt('a lantern festival');
    expect((mockParse.mock.calls[0][0] as any).messages[0].content).toMatch(
      /vertical 9:16/i
    );
  });

  // Asking only for "a voiceover describing the scene" produced three different
  // things across three renders: a written line, the user's own request read
  // back aloud, and no line at all — leaving the Arabic words for Veo to
  // invent, which is where it is weakest. The line has to be written here.
  it('requires narration to be an explicit written line', async () => {
    await service.generateVideoPrompt('a lantern festival', 'narration');
    const system = (mockParse.mock.calls[0][0] as any).messages[0].content;
    expect(system).toMatch(/exact words it says/i);
    expect(system).toMatch(/quotation marks/i);
    expect(system).toMatch(/never a restatement/i);
  });

  it('defaults to ambient audio when no intent is given', async () => {
    await service.generateVideoPrompt('a lantern festival');
    expect((mockParse.mock.calls[0][0] as any).messages[0].content).toMatch(
      /no spoken words/i
    );
  });

  it('returns an empty string when the call fails', async () => {
    mockParse.mockRejectedValue(new Error('boom'));
    expect(await service.generateVideoPrompt('a lantern festival')).toBe('');
  });

  it('returns an empty string when nothing was parsed', async () => {
    expect(await service.generateVideoPrompt('a lantern festival')).toBe('');
  });
});

describe('OpenaiService.pickClips', () => {
  beforeEach(() => {
    mockParse.mockReset();
    mockParse.mockResolvedValue({
      choices: [{ message: { parsed: { clips: [] } } }],
    });
  });

  // The call holds many constraints at once (length, overlap, language), so it
  // buys reasoning back like the other 'low' calls.
  it('runs gpt-5.6-luna at low reasoning with no temperature', async () => {
    await service.pickClips('a talk', 'Arabic', [], 3);
    const [params] = mockParse.mock.calls[0] as unknown as [
      { model: string; reasoning_effort: string; temperature?: number }
    ];
    expect(params.model).toBe('gpt-5.6-luna');
    expect(params.reasoning_effort).toBe('low');
    expect(params).not.toHaveProperty('temperature');
  });

  it('keeps its strict json schema response format', async () => {
    await service.pickClips('a talk', 'Arabic', [], 3);
    const [params] = mockParse.mock.calls[0] as unknown as [
      { response_format: { type: string; json_schema: { strict: boolean } } }
    ];
    expect(params.response_format.type).toBe('json_schema');
    expect(params.response_format.json_schema.strict).toBe(true);
  });
});
