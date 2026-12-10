import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { GetOrgFromRequest } from '@gitroom/nestjs-libraries/user/org.from.request';
import { Organization } from '@prisma/client';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { ApiTags } from '@nestjs/swagger';
import handleR2Upload from '@gitroom/nestjs-libraries/upload/r2.uploader';
import { FileInterceptor } from '@nestjs/platform-express';
import { streamUploadOptions } from '@gitroom/nestjs-libraries/upload/multer.stream.engine';
import { SaveMediaInformationDto } from '@gitroom/nestjs-libraries/dtos/media/save.media.information.dto';
import {
  DeleteMediaDto,
  MediaLibraryDto,
  MediaMonthDto,
} from '@gitroom/nestjs-libraries/dtos/media/media.library.dto';
import {
  EditImageWithPromptDto,
  GenerateImageWithPromptDto,
} from '@gitroom/nestjs-libraries/dtos/media/generate.image.dto';
import {
  CreateVideoDto,
  VideoDto,
} from '@gitroom/nestjs-libraries/dtos/videos/video.dto';
import { VideoFunctionDto } from '@gitroom/nestjs-libraries/dtos/videos/video.function.dto';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { SubscriptionException } from '@gitroom/backend/services/auth/permissions/permission.exception.class';
import { getErrorMessage } from '@gitroom/backend/services/auth/permissions/subscription.exception';
import { withHeartbeat } from '@gitroom/nestjs-libraries/agent/heartbeat';

@ApiTags('Media')
@Controller('/media')
export class MediaController {
  constructor(
    private _mediaService: MediaService,
    private _subscriptionService: SubscriptionService
  ) {}

  @Delete('/:id')
  deleteMedia(@GetOrgFromRequest() org: Organization, @Param('id') id: string) {
    return this._mediaService.deleteMedia(org.id, id);
  }

  // Marks the files deleted and answers nothing (Rule 12).
  @Delete('/')
  async deleteManyMedia(
    @GetOrgFromRequest() org: Organization,
    @Body() body: DeleteMediaDto
  ) {
    await this._mediaService.deleteManyMedia(org.id, body.ids);
  }

  @Post('/generate-video')
  async generateVideo(
    @GetOrgFromRequest() org: Organization,
    @Body() body: VideoDto,
    @Res({ passthrough: false }) res: Response
  ) {
    // Same contract as the two-phase route below: everything that can fail
    // with a meaningful status (credits, trial, unknown type, validation)
    // fails before the first byte, because the billing and finish-trial
    // dialogs key off the status code.
    const video = await this._mediaService.resolveVideo(org, body);

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Tell nginx not to buffer this NDJSON stream — buffered heartbeats cannot
    // keep the proxy connection alive.
    res.setHeader('X-Accel-Buffering', 'no');
    const write = (payload: object) => {
      res.write(JSON.stringify(payload) + '\n');
      (res as { flush?: () => void }).flush?.();
    };

    // A one-shot render has no yield points, so unlike the two-phase route a
    // disconnect cannot cancel it: the render finishes on the committed
    // credit and the video still lands in the media library.
    let disconnected = false;
    res.on('close', () => {
      disconnected = true;
    });

    try {
      for await (const event of withHeartbeat(
        this._mediaService.processVideo(org, body, video),
        20_000,
        () => ({ name: 'heartbeat' })
      )) {
        if (disconnected) {
          break;
        }
        write(event);
      }
    } catch (err) {
      // The stream has already started, so a normal HTTP error is no longer
      // possible. Emit a final error event instead; processVideo normalises
      // everything through generationError, so an HttpException here carries
      // a message written for the user.
      const message = this.streamErrorMessage(
        err,
        'Something went wrong while creating your video, please try again.'
      );
      write({ name: 'error', error: true, message });
    }

    res.end();
  }

  @Post('/generate-video/plan')
  planVideo(@GetOrgFromRequest() org: Organization, @Body() body: VideoDto) {
    return this._mediaService.planVideo(org, body);
  }

  @Post('/generate-video/create')
  async createVideo(
    @GetOrgFromRequest() org: Organization,
    @Body() body: CreateVideoDto,
    @Res({ passthrough: false }) res: Response
  ) {
    // Deliberately outside the try below: credit, trial and provider checks must
    // still be able to fail with a real status code. Once a byte is written the
    // status line is fixed at 200, and the billing and finish-trial dialogs key
    // off the status, not the body.
    const video = await this._mediaService.resolveTwoPhaseVideo(org, body);

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Tell nginx not to buffer this NDJSON stream — buffered heartbeats cannot
    // keep the proxy connection alive.
    res.setHeader('X-Accel-Buffering', 'no');
    // compression() buffers responses; flush after each event so it actually
    // leaves the process while the render is still running.
    const write = (payload: object) => {
      res.write(JSON.stringify(payload) + '\n');
      (res as { flush?: () => void }).flush?.();
    };

    // Writing to a closed socket does not throw, so without this the loop would
    // run the render to completion for a client that has gone away. Breaking
    // closes the generator chain, which stops the render and refunds the credit.
    // Worst case it is noticed one heartbeat late, which is close enough.
    let disconnected = false;
    res.on('close', () => {
      disconnected = true;
    });

    try {
      for await (const event of withHeartbeat(
        this._mediaService.createVideo(org, body, video),
        20_000,
        () => ({ name: 'heartbeat' })
      )) {
        if (disconnected) {
          break;
        }
        write(event);
      }
    } catch (err) {
      // The stream has already started, so a normal HTTP error is no longer
      // possible. Emit a final error event instead. createVideo normalises
      // everything through generationError, so an HttpException here carries a
      // message written for the user.
      const message = this.streamErrorMessage(
        err,
        'Something went wrong while creating your video, please try again.'
      );
      write({ name: 'error', error: true, message });
    }

    res.end();
  }

  @Post('/generate-image')
  async generateImage(
    @GetOrgFromRequest() org: Organization,
    @Req() req: Request,
    @Body('prompt') prompt: string
  ) {
    const image = await this._mediaService.generateImage(prompt, org);

    // only the design editor calls this route directly, and it keeps the
    // image on its canvas until the design is saved
    await this._subscriptionService.setCreditSource(
      org.id,
      image.creditId,
      'design_editor'
    );

    return {
      output: 'data:image/png;base64,' + image.output,
      creditId: image.creditId,
    };
  }

  @Post('/generate-image-with-prompt')
  async generateImageFromText(
    @GetOrgFromRequest() org: Organization,
    @Body() body: GenerateImageWithPromptDto,
    @Res({ passthrough: false }) res: Response
  ) {
    // Deliberately outside the stream: the credit check and every reference
    // refusal must still be able to fail with a real status code. Once a byte
    // is written the status line is fixed at 200, and the billing dialog keys
    // off the status, not the body.
    const prepared = await this._mediaService.resolveImageWithPrompt(org, body);
    return this.streamImage(
      res,
      this._mediaService.generateImageWithPrompt(org, body, prepared)
    );
  }

  @Post('/edit-image-with-prompt')
  async editImage(
    @GetOrgFromRequest() org: Organization,
    @Body() body: EditImageWithPromptDto,
    @Res({ passthrough: false }) res: Response
  ) {
    // Same contract as the generate route: the credit check and every refusal
    // of the image or its references happen before the first byte.
    const prepared = await this._mediaService.resolveImageEdit(org, body);
    return this.streamImage(
      res,
      this._mediaService.editImageWithPrompt(org, body, prepared)
    );
  }

  @Post('/upload-server')
  @UseInterceptors(FileInterceptor('file', streamUploadOptions()))
  async uploadServer(
    @GetOrgFromRequest() org: Organization,
    @UploadedFile() file: Express.Multer.File
  ) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }
    return this._mediaService.saveFile(
      org.id,
      file.filename,
      file.path,
      file.originalname
    );
  }

  @Post('/save-media')
  async saveMedia(
    @GetOrgFromRequest() org: Organization,
    @Req() req: Request,
    @Body('name') name: string,
    @Body('originalName') originalName: string
  ) {
    if (!name) {
      return false;
    }

    // the uploader only sends the bare object name the bucket upload returned,
    // anything else would make the stored path point outside the bucket
    if (
      !process.env.CLOUDFLARE_BUCKET_URL ||
      typeof name !== 'string' ||
      /[\\/]/.test(name) ||
      name === '.' ||
      name === '..'
    ) {
      throw new BadRequestException('Invalid file name');
    }

    return this._mediaService.saveFile(
      org.id,
      name,
      process.env.CLOUDFLARE_BUCKET_URL + '/' + name,
      originalName || undefined
    );
  }

  @Post('/information')
  saveMediaInformation(
    @GetOrgFromRequest() org: Organization,
    @Body() body: SaveMediaInformationDto
  ) {
    return this._mediaService.saveMediaInformation(org.id, body);
  }

  @Post('/upload-simple')
  @UseInterceptors(FileInterceptor('file', streamUploadOptions()))
  async uploadSimple(
    @GetOrgFromRequest() org: Organization,
    @UploadedFile('file') file: Express.Multer.File,
    @Body('preventSave') preventSave: string = 'false',
    @Body('creditIds') creditIds?: string
  ) {
    if (!file) {
      throw new BadRequestException('No file provided');
    }

    if (preventSave === 'true') {
      return { path: file.path };
    }

    const media = await this._mediaService.saveFile(
      org.id,
      file.filename,
      file.path,
      file.originalname
    );

    // the AI images the design editor generated and kept in this design
    if (creditIds) {
      await this._subscriptionService.linkCreditsToMedia(
        org.id,
        creditIds.split(','),
        media.id
      );
    }

    return media;
  }

  @Post('/:endpoint')
  async uploadFile(
    @GetOrgFromRequest() org: Organization,
    @Req() req: Request,
    @Res() res: Response,
    @Param('endpoint') endpoint: string
  ) {
    const upload = await handleR2Upload(endpoint, req, res);
    // a rejected or failed completion has already answered with its own status
    if (endpoint !== 'complete-multipart-upload' || res.headersSent) {
      return upload;
    }

    // @ts-ignore
    const name = upload.Location.split('/').pop();
    const originalName = req.body?.file?.name;

    const saveFile = await this._mediaService.saveUploadedFile(
      org.id,
      name,
      // @ts-ignore
      upload.Location,
      originalName || undefined
    );

    res.status(200).json({ ...upload, saved: saveFile });
  }

  @Get('/:id/status')
  getMediaStatus(
    @GetOrgFromRequest() org: Organization,
    @Param('id') id: string
  ) {
    return this._mediaService.getMediaStatus(org.id, id);
  }

  // A video card's check. The failure text stays out: the card shows fixed words,
  // and a provider's raw message has no reason to reach the browser.
  @Get('/generate-video/:jobId/status')
  async getGenerateVideoStatus(
    @GetOrgFromRequest() org: Organization,
    @Param('jobId') jobId: string
  ) {
    const { status, id, path } =
      await this._mediaService.getGenerateVideoStatus(org, jobId);

    return { status, id, path };
  }

  @Get('/')
  getMedia(
    @GetOrgFromRequest() org: Organization,
    @Query() query: MediaLibraryDto
  ) {
    return this._mediaService.getLibraryPage(org.id, query);
  }

  @Get('/month')
  getMonthCount(
    @GetOrgFromRequest() org: Organization,
    @Query() query: MediaMonthDto
  ) {
    return this._mediaService.countMonth(org.id, query);
  }

  @Get('/month/ids')
  getMonthIds(
    @GetOrgFromRequest() org: Organization,
    @Query() query: MediaMonthDto
  ) {
    return this._mediaService.monthIds(org.id, query);
  }

  @Get('/video-options')
  getVideos() {
    return this._mediaService.getVideoOptions();
  }

  @Post('/video/function')
  videoFunction(
    @Body() body: VideoFunctionDto
  ) {
    return this._mediaService.videoFunction(body.identifier, body.functionName, body.params);
  }

  @Get('/generate-video/:type/allowed')
  generateVideoAllowed(
    @GetOrgFromRequest() org: Organization,
    @Param('type') type: string
  ) {
    return this._mediaService.generateVideoAllowed(org, type);
  }

  @Get('/generate-image/allowed')
  generateImageAllowed(@GetOrgFromRequest() org: Organization) {
    return this._mediaService.generateImageAllowed(org);
  }

  // A refusal can meet a stream that has opened when two requests race for the
  // last credit: it says what the limit says, not the name of its class.
  private streamErrorMessage(err: unknown, fallback: string) {
    if (err instanceof SubscriptionException) {
      return getErrorMessage(err.getResponse() as any);
    }

    return err instanceof HttpException ? err.message : fallback;
  }

  /**
   * The stream section of the video routes, for an image render that has
   * already been resolved: from here on a failure can only travel as the last
   * frame.
   */
  private async streamImage(res: Response, frames: AsyncIterable<object>) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    // Tell nginx not to buffer this NDJSON stream — buffered heartbeats cannot
    // keep the proxy connection alive.
    res.setHeader('X-Accel-Buffering', 'no');
    // compression() buffers responses; flush after each event so it actually
    // leaves the process while the render is still running.
    const write = (payload: object) => {
      res.write(JSON.stringify(payload) + '\n');
      (res as { flush?: () => void }).flush?.();
    };

    // A render has no yield points, so a disconnect cannot cancel it: it
    // finishes on the committed credit and the image still lands in the media
    // library. Writing to a closed socket does not throw, so stop writing.
    let disconnected = false;
    res.on('close', () => {
      disconnected = true;
    });

    try {
      for await (const event of withHeartbeat(frames, 20_000, () => ({
        name: 'heartbeat',
      }))) {
        if (disconnected) {
          break;
        }
        write(event);
      }
    } catch (err) {
      // The stream has already started, so a normal HTTP error is no longer
      // possible. Emit a final error event instead. The render normalises
      // everything through generationError, so an HttpException here carries a
      // message written for the user.
      const message = this.streamErrorMessage(
        err,
        'Something went wrong while creating your image, please try again.'
      );
      write({ name: 'error', error: true, message });
    }

    res.end();
  }
}
