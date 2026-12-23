import { Global, Module } from '@nestjs/common';
import { AuroraReaderService } from './aurora-reader.service';

// Pool único al reader de Aurora, disponible en toda la app.
@Global()
@Module({
  providers: [AuroraReaderService],
  exports: [AuroraReaderService],
})
export class AuroraModule {}
