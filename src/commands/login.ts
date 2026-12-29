import { Command } from 'commander';
import { load_config, save_config } from '../config/config';
import { PROVIDERS } from '../agent/resolve';

export const loginCommand = new Command("login")
    .description('Lets user login into the provider (use it as default)')
    .option('-p, --provider <providerName>', 'Name of the provider (gemini, openai, anthropic)', '')
    .option('-a, --api_key <apiKey>', 'Your api key', '')
    .action((options) => {
        if (!PROVIDERS.includes(options.provider) || !options.api_key) {
            console.error(`Usage: harness providers login -p <${PROVIDERS.join("|")}> -a <apiKey>`);
            process.exitCode = 1;
            return;
        }
        const config = load_config();

        config.providers[options.provider] = {
            apiKey: options.api_key
        }
        if (!config.defaultProvider) config.defaultProvider = options.provider;  
        save_config(config);
        console.log("logging into " + options.provider)
    })





