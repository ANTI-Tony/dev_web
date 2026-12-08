/**
 * 由数据结构推导出的 TypeScript 类型。
 * 运行时校验用 `S.xxx`（见 schemas.ts），类型标注用这里的同名类型。
 */
import type { z } from 'zod';
import type * as S from './schemas';

export type RepoState = z.infer<typeof S.RepoState>;
export type ReleaseState = z.infer<typeof S.ReleaseState>;
export type FileState = z.infer<typeof S.FileState>;
export type ModerationState = z.infer<typeof S.ModerationState>;
export type UploadStatus = z.infer<typeof S.UploadStatus>;
export type ReportCategory = z.infer<typeof S.ReportCategory>;
export type ReportStatusValue = z.infer<typeof S.ReportStatusValue>;
export type ReportAction = z.infer<typeof S.ReportAction>;
export type UserRole = z.infer<typeof S.UserRole>;
export type AccountState = z.infer<typeof S.AccountState>;

export type ErrorBody = z.infer<typeof S.ErrorBody>;
export type UserRef = z.infer<typeof S.UserRef>;
export type Quota = z.infer<typeof S.Quota>;
export type Me = z.infer<typeof S.Me>;
export type SessionInfo = z.infer<typeof S.SessionInfo>;
export type UserProfile = z.infer<typeof S.UserProfile>;
export type Meta = z.infer<typeof S.Meta>;
export type SignupRequest = z.infer<typeof S.SignupRequest>;
export type UpdateProfileRequest = z.infer<typeof S.UpdateProfileRequest>;

export type CardExample = z.infer<typeof S.CardExample>;
export type CardDevice = z.infer<typeof S.CardDevice>;
export type CardProvenance = z.infer<typeof S.CardProvenance>;
export type Card = z.infer<typeof S.Card>;

export type RepoSummary = z.infer<typeof S.RepoSummary>;
export type RepoPage = z.infer<typeof S.RepoPage>;
export type RepoDetail = z.infer<typeof S.RepoDetail>;
export type CreateRepoRequest = z.infer<typeof S.CreateRepoRequest>;
export type UpdateRepoRequest = z.infer<typeof S.UpdateRepoRequest>;
export type StarState = z.infer<typeof S.StarState>;

export type FileFailure = z.infer<typeof S.FileFailure>;
export type ReleaseFile = z.infer<typeof S.ReleaseFile>;
export type ManifestFile = z.infer<typeof S.ManifestFile>;
export type ManifestCard = z.infer<typeof S.ManifestCard>;
export type Manifest = z.infer<typeof S.Manifest>;
export type ReleaseSummary = z.infer<typeof S.ReleaseSummary>;
export type ReleasePage = z.infer<typeof S.ReleasePage>;
export type ReleaseDetail = z.infer<typeof S.ReleaseDetail>;
export type CreateReleaseRequest = z.infer<typeof S.CreateReleaseRequest>;
export type UpdateReleaseRequest = z.infer<typeof S.UpdateReleaseRequest>;
export type PublishRequest = z.infer<typeof S.PublishRequest>;

export type UploadedPart = z.infer<typeof S.UploadedPart>;
export type UploadSession = z.infer<typeof S.UploadSession>;
export type CreateUploadRequest = z.infer<typeof S.CreateUploadRequest>;
export type CreateUploadResponse = z.infer<typeof S.CreateUploadResponse>;
export type SignedPart = z.infer<typeof S.SignedPart>;
export type SignPartsResponse = z.infer<typeof S.SignPartsResponse>;
export type CompleteUploadRequest = z.infer<typeof S.CompleteUploadRequest>;
export type DownloadGrant = z.infer<typeof S.DownloadGrant>;

export type CreateReportRequest = z.infer<typeof S.CreateReportRequest>;
export type ReportReceipt = z.infer<typeof S.ReportReceipt>;
export type ReportStatus = z.infer<typeof S.ReportStatus>;
export type AdminReport = z.infer<typeof S.AdminReport>;
export type AdminReportPage = z.infer<typeof S.AdminReportPage>;
export type ReportDecisionRequest = z.infer<typeof S.ReportDecisionRequest>;
export type AdminUser = z.infer<typeof S.AdminUser>;
export type AdminUserPage = z.infer<typeof S.AdminUserPage>;
export type UpdateQuotaRequest = z.infer<typeof S.UpdateQuotaRequest>;
export type AuditEvent = z.infer<typeof S.AuditEvent>;
export type AuditPage = z.infer<typeof S.AuditPage>;
export type OpsStats = z.infer<typeof S.OpsStats>;

export type ListReposQuery = z.infer<typeof S.ListReposQuery>;
