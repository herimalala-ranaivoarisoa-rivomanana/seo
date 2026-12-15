import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Post, UnauthorizedException, Patch } from "@nestjs/common";
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { loginSchema, refreshSchema, registerSchema, updateProfileSchema, type LoginInput, type RefreshInput, type RegisterInput, type UpdateProfileInput } from "@seo/validators";
import { CurrentUser } from "../common/decorators/current-user.decorator.js";
import { Public } from "../common/decorators/public.decorator.js";
import { zodPipe } from "../common/pipes/zod-validation.pipe.js";
import type { AuthenticatedUser } from "../common/types/authenticated-request.js";
import { UsersService } from "../users/users.service.js";
import { AuthService } from "./auth.service.js";

const credentialsBody = {
  schema: {
    type: "object",
    properties: {
      email: { type: "string", format: "email", example: "you@company.com" },
      password: { type: "string", format: "password", example: "supersecret1" },
    },
    required: ["email", "password"],
  },
};

/** Authentication endpoints: register, login, refresh rotation, logout, me.
 * Credential endpoints are rate-limited per IP (brute-force protection):
 * register/login 5/min, refresh 20/min (see @Throttle below). */
@ApiTags("auth")
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(UsersService) private readonly users: UsersService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("register")
  @ApiOperation({ summary: "Register a user and create their first organization (OWNER)" })
  @ApiBody(credentialsBody)
  @ApiResponse({ status: 201, description: "Account created; returns token pair + organization" })
  @ApiResponse({ status: 409, description: "Email already registered" })
  async register(
    @Body(zodPipe(registerSchema)) input: RegisterInput,
  ): Promise<Awaited<ReturnType<AuthService["register"]>>> {
    return this.auth.register(input);
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Email/password login" })
  @ApiBody(credentialsBody)
  @ApiResponse({ status: 200, description: "Token pair issued" })
  @ApiResponse({ status: 401, description: "Invalid credentials" })
  async login(@Body(zodPipe(loginSchema)) input: LoginInput): Promise<Awaited<ReturnType<AuthService["login"]>>> {
    return this.auth.login(input);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Rotate a refresh token (single-use)" })
  async refresh(@Body(zodPipe(refreshSchema)) input: RefreshInput): Promise<Awaited<ReturnType<AuthService["refresh"]>>> {
    return this.auth.refresh(input.refreshToken);
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({ summary: "Revoke the current session" })
  async logout(@CurrentUser() user: AuthenticatedUser | undefined): Promise<{ ok: true }> {
    await this.auth.logout(user?.sessionId);
    return { ok: true };
  }

  @Get("me")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Current user profile with organization memberships" })
  async me(@CurrentUser() user: AuthenticatedUser | undefined): Promise<NonNullable<Awaited<ReturnType<UsersService["getProfile"]>>>> {
    if (!user) throw new UnauthorizedException("Authentication required");
    const profile = await this.users.getProfile(user.userId);
    if (!profile) throw new UnauthorizedException("User no longer exists");
    return profile;
  }
  @Patch("me")
  @ApiBearerAuth()
  @ApiOperation({ summary: "Update the current user profile (display name)" })
  async updateMe(
    @CurrentUser() user: AuthenticatedUser | undefined,
    @Body(zodPipe(updateProfileSchema)) input: UpdateProfileInput,
  ) {
    if (!user) throw new UnauthorizedException("Authentication required");
    return this.users.updateProfile(user.userId, input);
  }

}
