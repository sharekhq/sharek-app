import 'reflect-metadata';
import { validate } from 'class-validator';
import { CreateOrgUserDto } from '@gitroom/nestjs-libraries/dtos/auth/create.org.user.dto';
import { LoginUserDto } from '@gitroom/nestjs-libraries/dtos/auth/login.user.dto';

const failedFields = async (dto: object) =>
  (await validate(dto)).map((error) => error.property);

describe.each([
  [
    'CreateOrgUserDto',
    () =>
      Object.assign(new CreateOrgUserDto(), {
        company: 'Acme',
        email: 'a@b.com',
        password: 'secret-password',
      }),
  ],
  [
    'LoginUserDto',
    () =>
      Object.assign(new LoginUserDto(), {
        email: 'a@b.com',
        password: 'secret-password',
      }),
  ],
])('%s, the provider name', (_name, make) => {
  it.each(['GOOGLE', 'GITHUB', 'LOCAL'])('accepts %s', async (provider) => {
    expect(await failedFields(Object.assign(make(), { provider }))).toEqual([]);
  });

  it.each(['FACEBOOK', 'google', '', 'LOCAL; DROP'])(
    'refuses an unknown provider name "%s"',
    async (provider) => {
      expect(await failedFields(Object.assign(make(), { provider }))).toContain(
        'provider'
      );
    }
  );

  it('refuses a body without a provider', async () => {
    expect(await failedFields(make())).toContain('provider');
  });
});
