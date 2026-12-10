import {
  IsBoolean,
  IsDefined,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Provider } from '@prisma/client';

export class CreateOrgUserDto {
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  @IsDefined()
  // an email sign-up always has its own password and address, whatever
  // else the body carries
  @ValidateIf((o) => o.provider === 'LOCAL' || !o.providerToken)
  password: string;

  @IsIn([
    'LOCAL',
    'GITHUB',
    'GOOGLE',
    'APPLE',
    'FARCASTER',
    'WALLET',
    'GENERIC',
  ])
  @IsDefined()
  provider: Provider;

  @IsString()
  @IsDefined()
  @ValidateIf((o) => !o.password)
  providerToken: string;

  @IsEmail()
  @IsDefined()
  @ValidateIf((o) => o.provider === 'LOCAL' || !o.providerToken)
  email: string;

  @IsString()
  @IsDefined()
  @MinLength(3)
  @MaxLength(128)
  company: string;

  datafast_visitor_id: string;

  // How the visitor arrived. Undecorated on purpose: a value pickAttribution
  // cannot keep is dropped, never a reason to refuse the sign-up.
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  ref?: string;
  gclid?: string;
  fbclid?: string;
  ttclid?: string;
  referrer?: string;
  landing_url?: string;

  // Click ids of attribution tools (LeadJourney, ...) by the URL parameter
  // the app kept them from, checked by AttributionService
  attribution?: Record<string, string>;

  // Sent by the web app when it runs the ads pixels (the mobile app doesn't):
  // the sign-up goes to the platforms from the server, where the email is
  // known, and the response gives the browser pixels the same event id
  @IsOptional()
  @IsBoolean()
  trackSignup?: boolean;
}
