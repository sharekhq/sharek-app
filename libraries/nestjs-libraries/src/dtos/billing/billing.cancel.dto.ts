import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class BillingCancelDto {
  @IsOptional()
  @IsBoolean()
  cancel?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string;
}
