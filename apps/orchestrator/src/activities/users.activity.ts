import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';

@Injectable()
@Activity()
export class UsersActivity {
  constructor(private _usersService: UsersService) {}

  @ActivityMethod()
  async syncAnalyticsPeople() {
    return this._usersService.syncAnalyticsPeople();
  }
}
