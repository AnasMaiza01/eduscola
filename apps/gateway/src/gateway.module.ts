import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { BusModule } from '@eduscola/bus';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './auth/auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { AuthController } from './auth/auth.controller';
import { HealthController, MeController } from './health.controller';
import { StudentsController } from './students/students.controller';
import { TeachersController } from './teachers/teachers.controller';
import { CoursesController } from './courses/courses.controller';
import { ClassesController } from './classes/classes.controller';
import { GradesController } from './grades/grades.controller';
import { TranscriptsController } from './transcripts/transcripts.controller';
import { AttendanceController } from './attendance/attendance.controller';
import { ExamsController } from './exams/exams.controller';
import { ProgramsController } from './programs/programs.controller';
import { ModulesController } from './modules/modules.controller';
import { RolesController } from './roles/roles.controller';
import { UsersController } from './users/users.controller';
import { BrandingController } from './branding/branding.controller';
import { PaymentsController } from './payments/payments.controller';
import { TeacherPaymentsController } from './teacher-payments/teacher-payments.controller';
import { AdmissionsController } from './admissions/admissions.controller';
import { RoomsController, CalendarController, AcademicYearsController } from './scheduling/scheduling.controllers';
import { CoreClient } from './core-client.service';
import { ContextMiddleware } from './context/context.middleware';

/**
 * The gateway service — the HTTP front door and NOTHING else. It holds no
 * database and imports no core code: it depends only on @eduscola/bus (the
 * communication layer) + @eduscola/contracts. User/tenant lookups go to the
 * core service via CoreClient (RPC); Students requests go to the plugin host
 * via the EventBus. This is what makes the gateway independently deployable.
 */
@Module({
  imports: [BusModule],
  controllers: [
    HealthController,
    AuthController,
    MeController,
    StudentsController,
    TeachersController,
    CoursesController,
    ClassesController,
    GradesController,
    TranscriptsController,
    AttendanceController,
    ExamsController,
    ProgramsController,
    ModulesController,
    RolesController,
    UsersController,
    BrandingController,
    PaymentsController,
    TeacherPaymentsController,
    AdmissionsController,
    RoomsController,
    CalendarController,
    AcademicYearsController,
  ],
  providers: [AuthService, AuthGuard, RolesGuard, CoreClient],
})
export class GatewayModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Every request passes through tenant resolution first.
    consumer.apply(ContextMiddleware).forRoutes('*');
  }
}
