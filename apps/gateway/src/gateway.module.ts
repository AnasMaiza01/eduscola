import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import cookieParser = require('cookie-parser');
import { BusModule } from '@eduscola/bus';
import { AuthService } from './auth/auth.service';
import { AuthGuard } from './auth/auth.guard';
import { RolesGuard } from './auth/roles.guard';
import { FeatureGuard } from './auth/feature.guard';
import { DeletedTenantGuard } from './auth/deleted-tenant.guard';
import { TokenBlacklistService } from './auth/token-blacklist.service';
import { MfaService } from './auth/mfa.service';
import { SecurityHeadersMiddleware } from './middleware/security-headers.middleware';
import { RateLimitMiddleware } from './middleware/rate-limit.middleware';
import { OriginGuardMiddleware } from './middleware/origin-guard.middleware';
import { MfaEnforcementMiddleware } from './middleware/mfa-enforcement.middleware';
import { AuthController } from './auth/auth.controller';
import { SsoController } from './auth/sso.controller';
import { SsoService } from './auth/sso.service';
import { SessionService } from './auth/session.service';
import { HealthController, MeController } from './health.controller';
import { SetupController } from './setup/setup.controller';
import { StoredFileController } from './storage/stored-file.controller';
import { StudentsController } from './students/students.controller';
import { PreEnrollController } from './students/pre-enroll.controller';
import { TeachersController } from './teachers/teachers.controller';
import { CoursesController } from './courses/courses.controller';
import { ClassesController } from './classes/classes.controller';
import { ClassSubjectFormulaController } from './classes/class-subject-formula.controller';
import { GradesController } from './grades/grades.controller';
import { TranscriptsController } from './transcripts/transcripts.controller';
import { AttendanceController } from './attendance/attendance.controller';
import { ExamsController } from './exams/exams.controller';
import { ExamGroupsController } from './exams/exam-groups.controller';
import { ProgramsController } from './programs/programs.controller';
import { PublicProgramsController } from './programs/public-programs.controller';
import { BlogController } from './blog/blog.controller';
import { ContactController } from './contact/contact.controller';
import { ComplaintsController } from './complaints/complaints.controller';
import { LeadsController } from './leads/leads.controller';
import { AntiSpamService } from './leads/anti-spam.service';
import { ModulesController } from './modules/modules.controller';
import { AcademicsController } from './academics/academics.controller';
import { RolesController } from './roles/roles.controller';
import { UsersController } from './users/users.controller';
import { UserAppearanceController } from './users/appearance.controller';
import { BrandingController } from './branding/branding.controller';
import { PublicBrandingController } from './branding/public-branding.controller';
import { ThemeController } from './theme/theme.controller';
import { PaymentsController } from './payments/payments.controller';
import { CashController } from './cash/cash.controller';
import { TeacherPaymentsController } from './teacher-payments/teacher-payments.controller';
import { AdmissionsController } from './admissions/admissions.controller';
import { RoomsController, CalendarController, AcademicYearsController, TimetableController } from './scheduling/scheduling.controllers';
import { PlanningController } from './planning/planning.controller';
import { SubscriptionController } from './subscription/subscription.controller';
import { StripeWebhookController } from './subscription/stripe-webhook.controller';
import { RegistrationController } from './registration/registration.controller';
import { AdminRegistrationsController } from './admin/admin-registrations.controller';
import { ParentsController } from './parents/parents.controller';
import { TeacherPortalController, StudentPortalController, ParentPortalController } from './portal/portal.controllers';
import { MaterialsController } from './materials/materials.controller';
import { NotificationsController } from './notifications/notifications.controller';
import { SearchController } from './search/search.controller';
import { AnalyticsController } from './analytics/analytics.controller';
import { StatisticsController } from './statistics/statistics.controller';
import { DashboardController } from './dashboard/dashboard.controller';
import { AiController } from './ai/ai.controller';
import { AssistantController } from './assistant/assistant.controller';
import { McpController } from './assistant/mcp.controller';
import { AssistantService } from './assistant/assistant.service';
import { AssistantActions } from './assistant/actions.service';
import { AssistantAccess } from './assistant/access.service';
import { AssistantMcpServerFactory } from './assistant/mcp.server';
import { IsoRequirementsController, IsoAuditsController, IsoCompetenciesController, IsoController, IsoStudentCompetenciesController } from './iso/iso.controllers';
import { FeedbackController } from './feedback/feedback.controller';
import { MessagesController } from './messages/messages.controller';
import { AudienceService } from './messages/audience.service';
import { InternshipsController } from './internships/internships.controller';
import { InternshipsCompanyController } from './internships/internships-company.controller';
import { DocumentsController } from './documents/documents.controller';
import { PdfService } from './documents/pdf.service';
import { TemplateRenderer } from './documents/template-renderer.service';
import { GeneratedDocumentTemplateService } from './documents/generated-document-template.service';
import { TeacherSessionsController, TeacherAttendanceController } from './teacher-sessions/teacher-sessions.controller';
import { DeliberationController } from './deliberation/deliberation.controller';
import { AuditController, ErrorsController } from './audit/audit.controller';
import { ImportController } from './import/import.controller';
import { AssistedImportController } from './import/assisted-import.controller';
import { ImportArchiveController } from './import/import-archive.controller';
import { AssistedImportService } from './import/assisted-import.service';
import { AdministrationController } from './administration/administration.controller';
import { DataExportController } from './administration/data-export.controller';
import { AdminTenantsController } from './admin/admin-tenants.controller';
import { AdminUsersController } from './admin/admin-users.controller';
import { AdminBackupController } from './admin/admin-backup.controller';
import { AdminSystemController } from './admin/admin-system.controller';
import { AdminAssistantController } from './admin/admin-assistant.controller';
import { AdminFeedbackController } from './admin/admin-feedback.controller';
import { AdminLeadsController } from './admin/admin-leads.controller';
import { AdminSubscriptionRequestsController } from './admin/admin-subscription-requests.controller';
import { AdminAnalyticsController } from './admin/admin-analytics.controller';
import { CmsController } from './cms/cms.controller';
import { PublicCmsController } from './cms/public-cms.controller';
import { AdminCapabilityGuard } from './auth/admin-capability.guard';
import { MetricsController } from './metrics/metrics.controller';
import { MetricsMiddleware } from './metrics/metrics.middleware';
import { SuperAdminGuard } from './auth/super-admin.guard';
import { AuditInterceptor } from './audit/audit.interceptor';
import { CoreClient } from './core-client.service';
import { ScopeService } from './scope/scope.service';
import { ContextMiddleware } from './context/context.middleware';
import { SubdomainTenantResolver } from './middleware/subdomain.tenant.resolver';
import { TenancyModule } from './tenancy/tenancy.module';
import { MarketplaceController } from './marketplace/marketplace.controller';
import { HealthInternshipsController } from './health-internships/health-internships.controller';
import { HealthPluginEnabledGuard } from './health-internships/health-plugin-enabled.guard';
import { HealthEvaluationLinkController } from './health-internships/health-evaluation-link.controller';
import { MobileAppController } from './mobile/mobile-app.controller';
import { MobileAppMiddleware } from './mobile/mobile-app.middleware';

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
    SetupController,
    StoredFileController,
    MobileAppController,
    MetricsController,
    AuthController,
    SsoController,
    MeController,
    StudentsController,
    PreEnrollController,
    TeachersController,
    CoursesController,
    ClassesController,
    ClassSubjectFormulaController,
    GradesController,
    TranscriptsController,
    AttendanceController,
    ExamsController,
    ExamGroupsController,
    ProgramsController,
    PublicProgramsController,
    BlogController,
    ContactController,
    ComplaintsController,
    LeadsController,
    ModulesController,
    AcademicsController,
    RolesController,
    UsersController,
    UserAppearanceController,
    BrandingController,
    PublicBrandingController,
    ThemeController,
    PaymentsController,
    CashController,
    TeacherPaymentsController,
    AdmissionsController,
    RoomsController,
    CalendarController,
    AcademicYearsController,
    TimetableController,
    PlanningController,
    SubscriptionController,
    StripeWebhookController,
    RegistrationController,
    AdminRegistrationsController,
    ParentsController,
    TeacherPortalController,
    StudentPortalController,
    ParentPortalController,
    SearchController,
    AnalyticsController,
    StatisticsController,
    DashboardController,
    AiController,
    AssistantController,
    McpController,
    IsoRequirementsController,
    IsoAuditsController,
    IsoCompetenciesController,
    IsoStudentCompetenciesController,
    IsoController,
    FeedbackController,
    MessagesController,
    // Before InternshipsController: `company/:token` must be matched ahead of `:id`.
    InternshipsCompanyController,
    InternshipsController,
    DocumentsController,
    TeacherSessionsController,
    TeacherAttendanceController,
    DeliberationController,
    AuditController,
    ErrorsController,
    ImportController,
    AssistedImportController,
    ImportArchiveController,
    AdministrationController,
    DataExportController,
    MarketplaceController,
    HealthEvaluationLinkController,
    HealthInternshipsController,
    AdminTenantsController,
    AdminUsersController,
    AdminSystemController,
    AdminBackupController,
    AdminAssistantController,
    AdminFeedbackController,
    AdminLeadsController,
    AdminSubscriptionRequestsController,
    AdminAnalyticsController,
    CmsController,
    PublicCmsController,
    MaterialsController,
    NotificationsController,
  ],
  providers: [
    AssistantService,
    AssistantActions,
    AssistantAccess,
    AssistantMcpServerFactory,
    AssistedImportService,
    AuthService,
    AuthGuard,
    RolesGuard,
    HealthPluginEnabledGuard,
    SuperAdminGuard,
    FeatureGuard,
    // Global: runs on EVERY route. Blocks members of soft-deleted/purged tenants
    // (0035); skips super admins, anonymous requests, and routes that resolve no
    // member tenant. Registered BEFORE the AuthGuard list so it also shields
    // routes without an explicit guard.
    { provide: APP_GUARD, useClass: DeletedTenantGuard },
    TokenBlacklistService,
    MfaService,
    SessionService,
    SsoService,
    RateLimitMiddleware,
    MobileAppMiddleware,
    CoreClient,
    ScopeService,
    AudienceService,
    PdfService,
    TemplateRenderer,
    GeneratedDocumentTemplateService,
    AntiSpamService,
    AdminCapabilityGuard,
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class GatewayModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Security edge runs FIRST: set hardened response headers, apply rate limits,
    // and validate Origin/Referer on mutating requests — before any tenant
    // resolution or auth work. All three are env-gated and default to a safe,
    // non-breaking posture (see each middleware). THEN resolve the tenant from
    // the subdomain and stamp the request context (which also enforces the token
    // matches that subdomain, and now rejects revoked tokens). Order matters.
    consumer
      .apply(
        // First in the chain so it times the ENTIRE request (incl. other
        // middleware). No-op unless PROMETHEUS_ENABLED.
        MetricsMiddleware,
        cookieParser(),
        SecurityHeadersMiddleware,
        // Before rate limiting, so an outdated phone always receives the store
        // message rather than 429. No-op unless the client is the mobile app
        // and the lock is on (production, unless MOBILE_APP_LOCK overrides).
        MobileAppMiddleware,
        RateLimitMiddleware,
        OriginGuardMiddleware,
        SubdomainTenantResolver,
        ContextMiddleware,
        // Runs AFTER ContextMiddleware so req.user is populated; gates MFA-less
        // accounts once their grace period lapses (opt-in via MFA_ENFORCED).
        MfaEnforcementMiddleware,
      )
      .forRoutes('*');
  }
}
