import { Construct } from "constructs";
import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import { NodejsFunction, OutputFormat } from "aws-cdk-lib/aws-lambda-nodejs";
import * as cr from "aws-cdk-lib/custom-resources";
import * as logs from "aws-cdk-lib/aws-logs";
import * as path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CollabTicketPublicKeyProps {
  keyArn: string;
}

export class CollabTicketPublicKey extends Construct {
  public readonly publicKeyPem: string;

  constructor(
    scope: Construct,
    id: string,
    props: CollabTicketPublicKeyProps,
  ) {
    super(scope, id);

    const role = new iam.Role(this, "HandlerRole", {
      assumedBy: new iam.ServicePrincipal("lambda.amazonaws.com"),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          "service-role/AWSLambdaBasicExecutionRole",
        ),
      ],
    });
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["kms:GetPublicKey"],
        resources: [props.keyArn],
      }),
    );

    const functionHandler = new NodejsFunction(this, "Handler", {
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: path.join(__dirname, "getPublicKeyHandler.ts"),
      handler: "handler",
      role,
      timeout: cdk.Duration.seconds(30),
      memorySize: 256,
      logGroup: new logs.LogGroup(this, "HandlerLogGroup", {
        retention: logs.RetentionDays.ONE_WEEK,
      }),
      bundling: {
        format: OutputFormat.ESM,
        mainFields: ["module", "main"],
        banner:
          "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
    });
    const provider = new cr.Provider(this, "Provider", {
      onEventHandler: functionHandler,
      logGroup: new logs.LogGroup(this, "ProviderLogGroup", {
        retention: logs.RetentionDays.ONE_WEEK,
      }),
    });
    const resource = new cdk.CustomResource(this, "Resource", {
      serviceToken: provider.serviceToken,
      properties: { KmsKeyArn: props.keyArn },
    });
    this.publicKeyPem = resource.getAttString("PublicKeyPem");
  }
}
