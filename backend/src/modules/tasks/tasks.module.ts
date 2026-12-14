import { Module } from '@nestjs/common';
import { PrismaModule } from '../../infra/prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { AssignmentNotificationsController } from './assignment-notifications.controller';
import { AssignmentNotificationsService } from './assignment-notifications.service';
import { DueRemindersController } from './due-reminders.controller';
import { DueRemindersService } from './due-reminders.service';
import { LabelsController } from './labels.controller';
import { LabelsService } from './labels.service';
import { TasksController } from './tasks.controller';
import { TasksService } from './tasks.service';

@Module({
  imports: [AuthModule, PrismaModule],
  controllers: [TasksController, LabelsController, AssignmentNotificationsController, DueRemindersController],
  providers: [TasksService, LabelsService, AssignmentNotificationsService, DueRemindersService],
})
export class TasksModule {}
