import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { BusModule } from '@eduscola/bus';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './auth/auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { FeatureGuard } from './auth/feature.guard';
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
import { PublicProgramsController } from './programs/public-programs.controller';
import { BlogController } from './blog/blog.controller';
import { ContactController } from './contact/contact.controller';
import { ModulesController } from './modules/modules.controller';
import { RolesController } from './roles/roles.controller';
import { UsersController } from './users/users.controller';
import { BrandingController } from './branding/branding.controller';
import { PaymentsController } from './payments/payments.controller';
import { TeacherPaymentsController } from './teacher-payments/teacher-payments.controller';
import { AdmissionsController } from './admissions/admissions.controller';
import { RoomsController, CalendarController, AcademicYearsController, TimetableController } from './scheduling/scheduling.controllers';
import { SubscriptionController } from './subscription/subscription.controller';
import { ParentsController } from './parents/parents.controller';
import { TeacherPortalController, StudentPortalController, ParentPortalController } from './portal/portal.controllers';
import { SearchController } from './search/search.controller';
import { AnalyticsController } from './analytics/analytics.controller';
import { AiController } from './ai/ai.controller';
import { IsoRequirementsController, IsoAuditsController, IsoCompetenciesController, IsoController } from './iso/iso.controllers';
import { FeedbackController } from './feedback/feedback.controller';
import { MessagesController } from './messages/messages.controller';
import { InternshipsController } from './internships/internships.controller';
import { DocumentsController } from './documents/documents.controller';
import { PdfService } from './documents/pdf.service';
import { TeacherSessionsController, TeacherAttendanceController } from './teacher-sessions/teacher-sessions.controller';
import { DeliberationController } from './deliberation/deliberation.controller';
import { AuditController, ErrorsController } from './audit/audit.controller';
import { ImportController } from './import/import.controller';
import { LmsController } from './lms/lms.controller';
import { I18nController } from './i18n/i18n.controller';
import { AuditInterceptor } from './audit/audit.interceptor';
import { CoreClient } from './core-client.service';
import { ContextMiddleware } from './context/context.middleware';
import { SubdomainTenantResolver } from './middleware/subdomain.tenant.resolver';
import { TenancyModule } from './tenancy/tenancy.module';

/**
 * The gateway service — the HTTP front door and NOTHING else. It holds no
 * database and imports no core code: it depends only on @eduscola/bus (the
 * communication layer) + @eduscola/contracts. User/tenant lookups go to the
 * core service via CoreClient (RPC); Students requests go to the plugin host
 * via the EventBus. This is what makes the gateway independently deployable.
 */
@Module({
  imports: [BusModule, TenancyModule],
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
    PublicProgramsController,
    BlogController,
    ContactController,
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
    TimetableController,
    SubscriptionController,
    ParentsController,
    TeacherPortalController,
    StudentPortalController,
    ParentPortalController,
    SearchController,
    AnalyticsController,
    AiController,
    IsoRequirementsController,
    IsoAuditsController,
    IsoCompetenciesController,
    IsoController,
    FeedbackController,
    MessagesController,
    InternshipsController,
    DocumentsController,
    TeacherSessionsController,
    TeacherAttendanceController,
    DeliberationController,
    AuditController,
    ErrorsController,
    ImportController,
    LmsController,
    I18nController,
  ],
  providers: [AuthService, AuthGuard, RolesGuard, FeatureGuard, CoreClient, PdfService, { provide: APP_INTERCEPTOR, useClass: AuditInterceptor }],
})
export class GatewayModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Resolve the tenant from the subdomain FIRST, then stamp the request context
    // (which enforces the token matches that subdomain). Order matters.
    consumer.apply(SubdomainTenantResolver, ContextMiddleware).forRoutes('*');
  }
}
