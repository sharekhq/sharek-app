// Capture what the module-scope `new ChatOpenAI({...})` was constructed with,
// so the model configuration can be asserted without a network call.
const mockChatOpenAIFields: any[] = [];
jest.mock('@langchain/openai', () => ({
  ChatOpenAI: class {
    constructor(fields: any) {
      mockChatOpenAIFields.push(fields);
    }
  },
}));
jest.mock(
  '@gitroom/nestjs-libraries/database/prisma/posts/posts.service',
  () => ({ PostsService: class {} })
);

import './agent.graph.insert.service';

// gpt-5.x rejects any non-default temperature outright, and @langchain/openai
// forwards the field without stripping it, so a leftover `temperature` is a 400
// on the first request. Reasoning goes through `reasoning.effort`.
describe('AgentGraphInsertService model', () => {
  it('runs gpt-5.6-luna with reasoning off and no temperature', () => {
    expect(mockChatOpenAIFields).toHaveLength(1);
    const [fields] = mockChatOpenAIFields;
    expect(fields.model).toBe('gpt-5.6-luna');
    expect(fields.reasoning).toEqual({ effort: 'none' });
    expect(fields).not.toHaveProperty('temperature');
  });
});
