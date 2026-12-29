import "dotenv/config";
import { program } from 'commander';
import pkg from '../package.json';
import { modelsCommand } from './commands/models';
import { agentCommand } from './commands/agentCommand';
import { providerCommand } from './commands/provider-command';

program
  .name('harness')
  .description('Coding agent cli')
  .version(pkg.version)
  .option('-c, --continue', "reopen this folder's latest chat")
  .action(async (options) => {
    const { startTui } = await import("./tui");
    startTui({ continueLast: !!options.continue });
  })
  .addCommand(modelsCommand)
  .addCommand(agentCommand)
  .addCommand(providerCommand);
  
program.parse();
