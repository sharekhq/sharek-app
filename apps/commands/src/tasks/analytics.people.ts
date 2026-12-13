import { Command } from 'nestjs-command';
import { Injectable } from '@nestjs/common';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';

@Injectable()
export class AnalyticsPeople {
  constructor(private _usersService: UsersService) {}
  @Command({
    command: 'analytics:people',
    describe:
      'Give every account its email, name and creation date in PostHog, and remove them for deleted accounts',
  })
  async sync() {
    console.log(
      'PostHog people:',
      await this._usersService.syncAnalyticsPeople()
    );
    return true;
  }
}
