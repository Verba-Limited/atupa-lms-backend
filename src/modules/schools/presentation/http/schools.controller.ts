import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Actor } from '../../../../shared/application/actor';
import { UserRole } from '../../../../shared/domain/user-role';
import { CurrentUser } from '../../../../shared/presentation/decorators/current-user.decorator';
import { Public } from '../../../../shared/presentation/decorators/public.decorator';
import { Roles } from '../../../../shared/presentation/decorators/roles.decorator';
import { pageOf } from '../../../../shared/presentation/dto/pagination-query.dto';
import { ok } from '../../../../shared/presentation/http/api-response';
import { IdParam } from '../../../../shared/presentation/http/id-param';
import { MediaPurpose, MediaService } from '../../../media';
import {
  SubmitVerificationDto,
  VerificationDecisionDto,
} from '../../../identity/presentation/http/dto/admin-users.dto';
import { SchoolsService } from '../../application/schools.service';
import {
  AddMemberDto,
  JoinSchoolDto,
  MembersQueryDto,
  RegisterSchoolDto,
  SchoolProfileDto,
  SchoolsQueryDto,
  UpdateSchoolDto,
} from './dto/schools.dto';

@ApiTags('Schools')
@Controller('schools')
export class SchoolsController {
  constructor(
    private readonly schools: SchoolsService,
    private readonly media: MediaService,
  ) {}

  /** Public school sign-up: creates the school and its admin account. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  async register(@Body() dto: RegisterSchoolDto) {
    return ok(
      await this.schools.register(dto),
      'School registered successfully. Your admin account is ready.',
    );
  }

  @ApiBearerAuth()
  @Roles(UserRole.SUPER_ADMIN)
  @Post()
  async create(@Body() dto: SchoolProfileDto) {
    return ok(await this.schools.createByAdmin(dto), 'School created');
  }

  @ApiBearerAuth()
  @Roles(UserRole.SUPER_ADMIN)
  @Get()
  async list(@Query() query: SchoolsQueryDto) {
    return ok(
      await this.schools.list(
        {
          q: query.q,
          isActive: query.isActive,
          verificationStatus: query.verificationStatus,
        },
        pageOf(query),
      ),
    );
  }

  @ApiBearerAuth()
  @Get('mine')
  async mine(@CurrentUser() actor: Actor) {
    if (!actor.schoolId)
      throw new ForbiddenException('You do not belong to a school');
    return ok(await this.schools.get(actor, actor.schoolId));
  }

  @ApiBearerAuth()
  @Roles(UserRole.LEARNER, UserRole.TEACHER)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('join')
  async join(@CurrentUser() actor: Actor, @Body() dto: JoinSchoolDto) {
    return ok(await this.schools.join(actor, dto.joinCode), 'Joined school');
  }

  @ApiBearerAuth()
  @Get(':schoolId')
  async get(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
  ) {
    return ok(await this.schools.get(actor, schoolId));
  }

  @ApiBearerAuth()
  @Roles(UserRole.SCHOOL_ADMIN, UserRole.SUPER_ADMIN)
  @Patch(':schoolId')
  async update(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
    @Body() dto: UpdateSchoolDto,
  ) {
    return ok(
      await this.schools.update(actor, schoolId, dto),
      'School updated',
    );
  }

  @ApiBearerAuth()
  @Roles(UserRole.SUPER_ADMIN)
  @Delete(':schoolId')
  async remove(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
  ) {
    await this.schools.remove(actor, schoolId);
    return ok(null, 'School deleted');
  }

  @ApiBearerAuth()
  @Roles(UserRole.SCHOOL_ADMIN, UserRole.SUPER_ADMIN)
  @HttpCode(200)
  @Post(':schoolId/join-code/rotate')
  async rotate(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
  ) {
    return ok(
      await this.schools.rotateJoinCode(actor, schoolId),
      'Join code rotated',
    );
  }

  @ApiBearerAuth()
  @Roles(UserRole.SCHOOL_ADMIN, UserRole.SUPER_ADMIN)
  @Get(':schoolId/members')
  async members(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
    @Query() query: MembersQueryDto,
  ) {
    return ok(
      await this.schools.listMembers(
        actor,
        schoolId,
        query.role,
        pageOf(query),
      ),
    );
  }

  /** Add a teacher or student; they receive an email to set their password. */
  @ApiBearerAuth()
  @Roles(UserRole.SCHOOL_ADMIN, UserRole.SUPER_ADMIN)
  @Post(':schoolId/members')
  async addMember(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
    @Body() dto: AddMemberDto,
  ) {
    return ok(
      await this.schools.addMember(actor, schoolId, dto),
      'Member invited',
    );
  }

  @ApiBearerAuth()
  @Roles(UserRole.SCHOOL_ADMIN, UserRole.SUPER_ADMIN)
  @Delete(':schoolId/members/:userId')
  async removeMember(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
    @IdParam('userId') userId: string,
  ) {
    await this.schools.removeMember(actor, schoolId, userId);
    return ok(null, 'Member removed from school');
  }

  /** The school admin sends registration documents for ATUPA to check. */
  @ApiBearerAuth()
  @Roles(UserRole.SCHOOL_ADMIN)
  @Post(':schoolId/verification')
  async submitVerification(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
    @Body() dto: SubmitVerificationDto,
  ) {
    const assets = await this.media.requireOwnUploads(
      actor,
      dto.documents.map((d) => d.mediaId),
      MediaPurpose.VERIFICATION,
    );
    return ok(
      await this.schools.submitVerification(
        actor,
        schoolId,
        dto.documents.map((d, i) => ({
          mediaId: d.mediaId,
          url: assets[i].url,
          label: d.label,
        })),
        dto.note,
      ),
      'Documents submitted. ATUPA will review them shortly.',
    );
  }

  /** Super admin approves (Verified badge) or rejects (deactivates) a school. */
  @ApiBearerAuth()
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(200)
  @Post(':schoolId/verification/decision')
  async decideVerification(
    @CurrentUser() actor: Actor,
    @IdParam('schoolId') schoolId: string,
    @Body() dto: VerificationDecisionDto,
  ) {
    const approve = dto.decision === 'approve';
    return ok(
      await this.schools.decideVerification(
        actor,
        schoolId,
        approve,
        dto.reason,
      ),
      approve ? 'School verified' : 'School rejected',
    );
  }
}
