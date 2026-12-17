# DC-044 one-time setup, run by the account owner from their own computer. It creates what the
# deploy workflow needs before it can run: state bucket, image repository and the role it assumes.
# Run once per environment, preferably in separate AWS accounts.
terraform {
  required_version = ">= 1.11"
  required_providers {
    aws = { source = "hashicorp/aws", version = ">= 6.0, < 7.0" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "planpal", Environment = var.environment, ManagedBy = "terraform-bootstrap" } }
}

variable "environment" {
  type = string
  validation {
    condition     = contains(["rehearsal", "production"], var.environment)
    error_message = "environment must be rehearsal or production."
  }
}
variable "region" {
  type    = string
  default = "eu-central-1"
}
variable "github_repository" {
  type        = string
  default     = "Project-SENG/plan_Pal_APP"
  description = "owner/name, exactly as GitHub writes it. The role trust is case sensitive."
}
variable "create_oidc_provider" {
  type        = bool
  default     = true
  description = "false if this AWS account already trusts GitHub Actions."
}

data "aws_caller_identity" "current" {}

locals {
  name    = "planpal-${var.environment}"
  account = data.aws_caller_identity.current.account_id
  oidc    = var.create_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : "arn:aws:iam::${local.account}:oidc-provider/token.actions.githubusercontent.com"
}

resource "aws_s3_bucket" "state" {
  bucket = "${local.name}-tfstate-${local.account}"
  lifecycle { prevent_destroy = true }
}
resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" }
  }
}

resource "aws_ecr_repository" "api" {
  name                 = "${local.name}-api"
  image_tag_mutability = "IMMUTABLE"
  force_delete         = var.environment == "rehearsal"
  image_scanning_configuration { scan_on_push = true }
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# Only a job running in this GitHub environment can assume the role. A branch that removes
# "environment:" from the workflow gets no credentials; one that keeps it waits for approval.
data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.oidc]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repository}:environment:${var.environment}"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "${local.name}-deploy"
  assume_role_policy   = data.aws_iam_policy_document.trust.json
  max_session_duration = 3600
}

# Broad per service so Terraform can create and destroy the platform. The boundary that matters is
# who can assume the role (above) plus a separate account for production. IAM is limited by name.
data "aws_iam_policy_document" "deploy" {
  statement {
    sid = "Platform"
    actions = [
      "application-autoscaling:*", "budgets:*", "cloudfront:*", "ec2:*", "ecs:*", "elasticache:*",
      "elasticloadbalancing:*", "logs:*", "rds:*", "s3:*", "scheduler:*", "secretsmanager:*", "sqs:*",
    ]
    resources = ["*"]
  }
  statement {
    sid = "PlatformRoles"
    actions = [
      "iam:CreateRole", "iam:DeleteRole", "iam:GetRole", "iam:TagRole", "iam:UpdateAssumeRolePolicy",
      "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:GetRolePolicy", "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies", "iam:ListInstanceProfilesForRole", "iam:PassRole",
    ]
    resources = ["arn:aws:iam::${local.account}:role/${local.name}-app-*"]
  }
  statement {
    sid       = "AttachOnlyTheExecutionPolicy"
    actions   = ["iam:AttachRolePolicy", "iam:DetachRolePolicy"]
    resources = ["arn:aws:iam::${local.account}:role/${local.name}-app-*"]
    condition {
      test     = "ArnEquals"
      variable = "iam:PolicyARN"
      values   = ["arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"]
    }
  }
  statement {
    sid       = "ServiceLinkedRoles"
    actions   = ["iam:CreateServiceLinkedRole"]
    resources = ["arn:aws:iam::${local.account}:role/aws-service-role/*"]
  }
  statement {
    sid       = "PushImages"
    actions   = ["ecr:*"]
    resources = [aws_ecr_repository.api.arn]
  }
  statement {
    sid       = "EcrLogin"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  # The workflow must never be able to delete its own state history.
  statement {
    sid       = "KeepState"
    effect    = "Deny"
    actions   = ["s3:DeleteBucket", "s3:DeleteObjectVersion", "s3:PutBucketVersioning", "s3:PutBucketPolicy"]
    resources = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}

output "github_environment_variables" {
  description = "Add these as variables on the GitHub environment of the same name."
  value = {
    AWS_REGION      = var.region
    AWS_ROLE_ARN    = aws_iam_role.deploy.arn
    TF_STATE_BUCKET = aws_s3_bucket.state.bucket
    ECR_REPOSITORY  = aws_ecr_repository.api.repository_url
  }
}
