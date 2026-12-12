import {parsePackExtractArgs,runPackExtract,PACK_EXTRACT_USAGE} from '../src/features/study-pack/cli';

async function main(){
 const args=parsePackExtractArgs(process.argv.slice(2));
 if('error' in args)throw new Error(`${args.error}\n${PACK_EXTRACT_USAGE}`);
 const result=await runPackExtract(args);
 if(result.ok)process.stdout.write(result.output);
 else console.error(result.output);
 process.exitCode=result.exitCode;
}
main().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
